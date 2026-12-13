// Unit tests for the fee structure rules. The database is fully mocked: nothing here touches MySQL.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const ActivityLog = require('./activityLog.model');
const model = require('./feeStructure.model');

const auth = { id: 5, name: 'Admin User', role: 'admin' };

function setup(t, handler) {
  const log = [];
  const connection = {
    beginTransaction: async () => log.push('begin'),
    commit: async () => log.push('commit'),
    rollback: async () => log.push('rollback'),
    release: () => log.push('release'),
    execute: async (sql, args = []) => {
      log.push({ sql, args });
      if (sql.includes('CURDATE(), \'%Y-%m-%d\') AS today')) return [[{ today: '2026-12-12' }]];
      return handler(sql, args);
    },
  };
  const audits = [];
  t.mock.method(db, 'getConnection', async () => connection);
  t.mock.method(ActivityLog, 'record', async event => { audits.push(event); });
  t.mock.method(db, 'execute', async sql => {
    if (sql.includes('WHERE s.id = ?')) return [[{ id: 1, status: 'active', current_amount: '100.00', base_amount: '100.00', requires_program: 1, allow_multiple_active: 0, not_started: 0 }]];
    return [[]];
  });
  const writes = () => log.filter(item => typeof item === 'object' && /^(INSERT|UPDATE)/.test(item.sql.trim()));
  return {
    audits, writes, flow: () => log.filter(item => typeof item === 'string'),
    events: () => writes().filter(item => item.sql.includes('fee_structure_events')).map(item => item.args[1]),
  };
}

const category = (overrides = {}) => ({ id: 1, name: 'Tuition', requires_program: 1, allow_multiple_active: 0, status: 'active', ...overrides });
const base = { name: ' B.Tech Sem 1 Tuition ', category_id: 1, course_id: 3, academic_year_id: 2, amount: '125000', effective_from: '2026-07-01' };

/** A handler where every lookup succeeds, so a test only overrides what it checks. */
const happy = (extra = {}) => (sql, args) => {
  if (extra.before) { const result = extra.before(sql, args); if (result) return result; }
  if (sql.includes('FROM fee_categories WHERE id = ?')) return [[category(extra.category)]];
  if (sql.includes('FROM courses WHERE id = ?')) return [extra.noCourse ? [] : [{ id: 3 }]];
  if (sql.includes('FROM academic_years WHERE id = ?')) return [[{ id: 2 }]];
  if (sql.includes('FROM fee_structures WHERE category_id = ? AND academic_year_id = ?')) return [extra.conflict ? [{ id: 9, name: 'Old Tuition' }] : []];
  if (sql.startsWith('INSERT INTO fee_structures')) return [{ insertId: 42 }];
  return [{}];
};

test('creating a draft stores the amount as text, trims names and writes one "created" event', async t => {
  const ctx = setup(t, happy());
  await model.create(base, auth);
  const insert = ctx.writes().find(item => item.sql.startsWith('INSERT INTO fee_structures'));
  assert.deepEqual(insert.args, ['B.Tech Sem 1 Tuition', 1, 3, 2, '125000.00', null, 'draft', '2026-07-01', 5, 5]);
  assert.deepEqual(ctx.events(), ['created']);
  assert.deepEqual(ctx.flow(), ['begin', 'commit', 'release']);
  assert.equal(ctx.audits.length, 1);
  assert.equal(ctx.audits[0].module, 'fee-structure');
  assert.equal(ctx.audits[0].action, 'created');
});

test('creating and activating checks the one-active rule and records both events', async t => {
  const ctx = setup(t, happy());
  await model.create({ ...base, status: 'active' }, auth);
  assert.equal(ctx.writes().find(item => item.sql.startsWith('INSERT INTO fee_structures')).args[6], 'active');
  assert.deepEqual(ctx.events(), ['created', 'activated']);
});

test('a category that allows one active structure refuses a second one for the same program and year', async t => {
  const ctx = setup(t, happy({ conflict: true }));
  await assert.rejects(model.create({ ...base, status: 'active' }, auth), { status: 409, message: /"Old Tuition" is already the active Tuition structure/ });
  assert.equal(ctx.writes().length, 0);
  assert.equal(ctx.audits.length, 0);
  assert.deepEqual(ctx.flow(), ['begin', 'rollback', 'release']);
});

test('a category that allows several active structures does not run the conflict check', async t => {
  const ctx = setup(t, happy({ category: { name: 'Hostel', requires_program: 0, allow_multiple_active: 1 } }));
  await model.create({ ...base, course_id: null, status: 'active' }, auth);
  assert.equal(ctx.writes().filter(item => item.sql.startsWith('INSERT INTO fee_structures')).length, 1);
});

test('category rules decide whether a program is needed and whether the category is on', async t => {
  setup(t, happy());
  await assert.rejects(model.create({ ...base, course_id: null }, auth), { status: 400, message: /Tuition fees need a specific program/ });
  setup(t, happy({ category: { status: 'inactive' } }));
  await assert.rejects(model.create(base, auth), { status: 400, message: /switched off/ });
  setup(t, happy({ noCourse: true }));
  await assert.rejects(model.create(base, auth), { status: 400, message: /active program/ });
  setup(t, happy({ before: sql => (sql.includes('FROM fee_categories WHERE id = ?') ? [[]] : null) }));
  await assert.rejects(model.create(base, auth), { status: 400, message: /Choose a fee category/ });
});

test('input is validated before any query runs', async t => {
  const ctx = setup(t, happy());
  const bad = [
    [{ ...base, name: 'x' }, /at least 2/],
    [{ ...base, name: '' }, /Name is required/],
    [{ ...base, amount: '0' }, /greater than zero/],
    [{ ...base, amount: '-5' }, /number with at most 2 decimals/],
    [{ ...base, amount: '12.345' }, /at most 2 decimals/],
    [{ ...base, amount: '123456789' }, /99,999,999.99/],
    [{ ...base, amount: 'abc' }, /number/],
    [{ ...base, amount: Infinity }, /number/],
    [{ ...base, effective_from: '2026-02-30' }, /valid date/],
    [{ ...base, effective_from: '01/07/2026' }, /valid date/],
    [{ ...base, category_id: 0 }, /Choose a fee category/],
    [{ ...base, academic_year_id: null }, /Choose an academic year/],
    [{ ...base, course_id: 'abc' }, /valid program/],
    [{ ...base, description: 'x'.repeat(501) }, /500/],
    [{ ...base, status: 'archived' }, /Status/],
  ];
  for (const [input, message] of bad) await assert.rejects(model.create(input, auth), { status: 400, message }, JSON.stringify(input));
  assert.equal(ctx.writes().length, 0);
  assert.equal((await model.create({ ...base, amount: 99999999.99 }, auth)).id, 1);
  assert.equal(ctx.writes().find(item => item.sql.startsWith('INSERT INTO fee_structures')).args[4], '99999999.99');
});

test('a duplicate name in the same academic year becomes a 409', async t => {
  setup(t, happy({ before: sql => {
    if (sql.startsWith('INSERT INTO fee_structures')) throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY', sqlMessage: "Duplicate entry for key 'fee_structures.uq_fee_structure_live_name'" });
    return null;
  } }));
  await assert.rejects(model.create(base, auth), { status: 409, message: /already exists for that academic year/ });
});

const row = (overrides = {}) => ({ id: 7, name: 'B.Tech Sem 1 Tuition', description: null, category_id: 1, course_id: 3, academic_year_id: 2, amount: '125000.00', status: 'draft', effective_from: '2026-07-01', ...overrides });

test('a draft can change any field and writes an "updated" event', async t => {
  const ctx = setup(t, happy({ before: sql => (sql.includes('FROM fee_structures') && sql.includes('FOR UPDATE') ? [[row()]] : null) }));
  await model.update(7, { amount: '130000', name: 'Renamed' }, auth);
  const update = ctx.writes().find(item => item.sql.startsWith('UPDATE fee_structures'));
  assert.deepEqual(update.args, ['Renamed', null, 1, 3, 2, '130000.00', '2026-07-01', 5, 7]);
  assert.deepEqual(ctx.events(), ['updated']);
});

test('a restored draft that already has revisions cannot change its starting amount or date', async t => {
  let revised = true;
  const ctx = setup(t, happy({ before: sql => {
    if (sql.includes('FROM fee_structures') && sql.includes('FOR UPDATE')) return [[row()]];
    if (sql.includes('FROM fee_structure_revisions WHERE structure_id = ?')) return [revised ? [{ id: 3 }] : []];
    return null;
  } }));
  await assert.rejects(model.update(7, { amount: '140000' }, auth), { status: 409, message: /already has revisions/ });
  await assert.rejects(model.update(7, { effective_from: '2026-08-01' }, auth), { status: 409, message: /already has revisions/ });
  assert.equal(ctx.writes().length, 0);
  await model.update(7, { name: 'Renamed only' }, auth);
  assert.equal(ctx.writes().length, 2, 'a name change is still allowed');
  revised = false;
  await model.update(7, { amount: '140000' }, auth);
});
test('saving a draft with nothing changed writes nothing', async t => {
  const ctx = setup(t, happy({ before: sql => (sql.includes('FROM fee_structures') && sql.includes('FOR UPDATE') ? [[row()]] : null) }));
  await model.update(7, { name: 'B.Tech Sem 1 Tuition', amount: '125000.00' }, auth);
  assert.equal(ctx.writes().length, 0);
  assert.equal(ctx.audits.length, 0);
});

test('an active structure only allows name and description edits', async t => {
  const ctx = setup(t, happy({ before: sql => (sql.includes('FROM fee_structures') && sql.includes('FOR UPDATE') ? [[row({ status: 'active' })]] : null) }));
  for (const change of [{ amount: '130000' }, { category_id: 2 }, { course_id: 4 }, { course_id: null }, { academic_year_id: 9 }, { effective_from: '2026-08-01' }]) {
    await assert.rejects(model.update(7, change, auth), { status: 409, message: /cannot change on an active structure/ }, JSON.stringify(change));
  }
  assert.equal(ctx.writes().length, 0);
  await model.update(7, { name: 'Tuition 2026', description: ' new text ' }, auth);
  const update = ctx.writes().find(item => item.sql.startsWith('UPDATE fee_structures'));
  assert.deepEqual(update.args.slice(0, 2), ['Tuition 2026', 'new text']);
  await model.update(7, { amount: '125000' }, auth);
});

test('an archived structure cannot be edited and a missing one is a 404', async t => {
  let status = 'archived';
  setup(t, happy({ before: sql => (sql.includes('FROM fee_structures') && sql.includes('FOR UPDATE') ? (status ? [[row({ status })]] : [[]]) : null) }));
  await assert.rejects(model.update(7, { name: 'Another' }, auth), { status: 409, message: /Restore it first/ });
  status = null;
  await assert.rejects(model.update(7, { name: 'Another' }, auth), { status: 404 });
});

const lifecycle = (status, extra = {}) => happy({
  ...extra,
  before: (sql, args) => {
    if (sql.includes('FROM fee_structures WHERE id = ?') && sql.includes('FOR UPDATE')) return status ? [[{ id: 7, name: 'Hostel Plan A', category_id: 1, course_id: 3, academic_year_id: 2, status }]] : [[]];
    return extra.before ? extra.before(sql, args) : null;
  },
});

test('activating a draft checks the rules, then activates and logs it', async t => {
  const ctx = setup(t, lifecycle('draft'));
  await model.activate(7, auth);
  assert.match(ctx.writes()[0].sql, /SET status = 'active'/);
  assert.deepEqual(ctx.events(), ['activated']);
  assert.equal(ctx.audits[0].action, 'activated');
});

test('activating is refused for active, archived or conflicting structures and writes nothing', async t => {
  let ctx = setup(t, lifecycle('active'));
  await assert.rejects(model.activate(7, auth), { status: 409, message: /already active/ });
  ctx = setup(t, lifecycle('archived'));
  await assert.rejects(model.activate(7, auth), { status: 409, message: /Restore this structure/ });
  ctx = setup(t, lifecycle('draft', { conflict: true }));
  await assert.rejects(model.activate(7, auth), { status: 409, message: /already the active Tuition structure/ });
  assert.equal(ctx.writes().length, 0);
  ctx = setup(t, lifecycle(null));
  await assert.rejects(model.activate(7, auth), { status: 404 });
});

test('archiving works from draft or active and not twice; restoring returns to draft', async t => {
  let ctx = setup(t, lifecycle('active'));
  await model.archive(7, ' budget cut ', auth);
  assert.match(ctx.writes()[0].sql, /SET status = 'archived'/);
  assert.deepEqual(ctx.events(), ['archived']);
  assert.equal(ctx.writes()[1].args[2], 'budget cut');
  ctx = setup(t, lifecycle('archived'));
  await assert.rejects(model.archive(7, null, auth), { status: 409, message: /already archived/ });
  ctx = setup(t, lifecycle('archived'));
  await model.restore(7, auth);
  assert.match(ctx.writes()[0].sql, /SET status = 'draft'/);
  assert.deepEqual(ctx.events(), ['restored']);
  ctx = setup(t, lifecycle('active'));
  await assert.rejects(model.restore(7, auth), { status: 409, message: /Only an archived/ });
  assert.equal(ctx.writes().length, 0);
});

/* ---------- revisions ---------- */
const structure = (overrides = {}) => ({ id: 7, name: 'B.Tech Sem 1 Tuition', status: 'active', amount: '125000.00', effective_from: '2026-07-01', ...overrides });
const revisionHandler = ({ row = structure(), scheduled = [] } = {}) => (sql) => {
  if (sql.includes('FROM fee_structures WHERE id = ? FOR UPDATE')) return [row ? [row] : []];
  if (sql.includes('FROM fee_structure_revisions WHERE structure_id = ?')) return [scheduled];
  if (sql.startsWith('INSERT INTO fee_structure_revisions')) return [{ insertId: 11 }];
  return [{}];
};

test('scheduling a revision records the previous amount, the reason and an event', async t => {
  const ctx = setup(t, revisionHandler());
  await model.scheduleRevision(7, { new_amount: '135000', effective_from: '2027-07-01', reason: ' Annual increase ' }, auth);
  const insert = ctx.writes().find(item => item.sql.startsWith('INSERT INTO fee_structure_revisions'));
  assert.deepEqual(insert.args, [7, '125000.00', '135000.00', '2027-07-01', 'Annual increase', 5]);
  assert.deepEqual(ctx.events(), ['revision_scheduled']);
  assert.equal(ctx.audits[0].action, 'updated');
});

test('a later revision builds on the last scheduled amount, and dates must move forward', async t => {
  const scheduled = [{ effective_from: '2027-07-01', new_amount: '135000.00' }];
  let ctx = setup(t, revisionHandler({ scheduled }));
  await model.scheduleRevision(7, { new_amount: '140000', effective_from: '2028-07-01', reason: 'Second increase' }, auth);
  assert.equal(ctx.writes().find(item => item.sql.startsWith('INSERT INTO fee_structure_revisions')).args[1], '135000.00');
  ctx = setup(t, revisionHandler({ scheduled }));
  await assert.rejects(model.scheduleRevision(7, { new_amount: '140000', effective_from: '2027-07-01', reason: 'Same date' }, auth), { status: 409, message: /already scheduled for 2027-07-01/ });
  await assert.rejects(model.scheduleRevision(7, { new_amount: '140000', effective_from: '2027-01-01', reason: 'Earlier date' }, auth), { status: 409 });
  await assert.rejects(model.scheduleRevision(7, { new_amount: '135000', effective_from: '2028-07-01', reason: 'No change' }, auth), { status: 400, message: /same as the amount in force/ });
  assert.equal(ctx.writes().length, 0);
});

test('a revision needs an active structure, a date that is not in the past, and valid values', async t => {
  let ctx = setup(t, revisionHandler({ row: structure({ status: 'draft' }) }));
  await assert.rejects(model.scheduleRevision(7, { new_amount: '1', effective_from: '2027-01-01', reason: 'Because' }, auth), { status: 409, message: /Only an active structure/ });
  ctx = setup(t, revisionHandler({ row: structure({ status: 'archived' }) }));
  await assert.rejects(model.scheduleRevision(7, { new_amount: '1', effective_from: '2027-01-01', reason: 'Because' }, auth), { status: 409 });
  ctx = setup(t, revisionHandler());
  await assert.rejects(model.scheduleRevision(7, { new_amount: '130000', effective_from: '2026-12-11', reason: 'Yesterday' }, auth), { status: 400, message: /cannot be in the past/ });
  ctx = setup(t, revisionHandler({ row: structure({ effective_from: '2027-07-01' }) }));
  await assert.rejects(model.scheduleRevision(7, { new_amount: '130000', effective_from: '2027-01-01', reason: 'Too early' }, auth), { status: 400, message: /before the structure starts/ });
  await assert.rejects(model.scheduleRevision(7, { new_amount: '0', effective_from: '2027-08-01', reason: 'Zero' }, auth), { status: 400 });
  await assert.rejects(model.scheduleRevision(7, { new_amount: '130000', effective_from: 'soon', reason: 'Bad date' }, auth), { status: 400 });
  await assert.rejects(model.scheduleRevision(7, { new_amount: '130000', effective_from: '2027-08-01', reason: 'ab' }, auth), { status: 400, message: /at least 3/ });
  await assert.rejects(model.scheduleRevision(7, { new_amount: '130000', effective_from: '2027-08-01' }, auth), { status: 400, message: /Reason is required/ });
  ctx = setup(t, revisionHandler({ row: null }));
  await assert.rejects(model.scheduleRevision(7, { new_amount: '130000', effective_from: '2027-08-01', reason: 'Missing' }, auth), { status: 404 });
});

const cancelHandler = ({ revision = { id: 11, structure_id: 7, status: 'scheduled', effective_from: '2027-07-01', name: 'Tuition' }, later = [] } = {}) => (sql) => {
  if (sql.includes('FROM fee_structure_revisions r JOIN fee_structures s')) return [revision ? [revision] : []];
  if (sql.includes('effective_from > ? LIMIT 1')) return [later];
  return [{}];
};

test('an upcoming revision can be cancelled and the event is recorded', async t => {
  const ctx = setup(t, cancelHandler());
  await model.cancelRevision(11, auth);
  assert.match(ctx.writes()[0].sql, /SET status = 'cancelled'/);
  assert.deepEqual(ctx.events(), ['revision_cancelled']);
});

test('cancelling is refused when the revision is gone, applied, already cancelled or has a later one', async t => {
  let ctx = setup(t, cancelHandler({ revision: null }));
  await assert.rejects(model.cancelRevision(11, auth), { status: 404 });
  ctx = setup(t, cancelHandler({ revision: { id: 11, structure_id: 7, status: 'cancelled', effective_from: '2027-07-01', name: 'T' } }));
  await assert.rejects(model.cancelRevision(11, auth), { status: 409, message: /already cancelled/ });
  ctx = setup(t, cancelHandler({ revision: { id: 11, structure_id: 7, status: 'scheduled', effective_from: '2026-12-12', name: 'T' } }));
  await assert.rejects(model.cancelRevision(11, auth), { status: 409, message: /already taken effect/ });
  ctx = setup(t, cancelHandler({ later: [{ id: 12 }] }));
  await assert.rejects(model.cancelRevision(11, auth), { status: 409, message: /Cancel the later revision first/ });
  assert.equal(ctx.writes().length, 0);
});

/* ---------- categories ---------- */
test('category validation covers name, icon, status and rule switches', async t => {
  const calls = [];
  t.mock.method(ActivityLog, 'record', async event => { calls.push(event); });
  t.mock.method(db, 'execute', async (sql, args) => {
    if (sql.startsWith('INSERT INTO fee_categories')) { calls.push(args); return [{ insertId: 9 }]; }
    return [[{ id: 9, name: 'Library', description: null, icon: 'local_library', requires_program: 0, allow_multiple_active: 1, status: 'active', structure_count: 0, active_count: 0 }]];
  });
  const created = await model.createCategory({ name: ' Library ', icon: 'local_library', requires_program: false, allow_multiple_active: true }, auth);
  assert.equal(created.id, 9);
  assert.deepEqual(calls[0], ['Library', null, 'local_library', 0, 1, 'active', 5, 5]);
  await assert.rejects(model.createCategory({ name: 'x' }, auth), { status: 400, message: /at least 2/ });
  await assert.rejects(model.createCategory({ name: 'Library', icon: 'rocket' }, auth), { status: 400, message: /icon/ });
  await assert.rejects(model.createCategory({ name: 'Library', status: 'gone' }, auth), { status: 400, message: /Status/ });
  await assert.rejects(model.createCategory({ name: 'Library', requires_program: 'yes' }, auth), { status: 400, message: /on or off/ });
});

test('a duplicate category name becomes a 409', async t => {
  t.mock.method(ActivityLog, 'record', async () => {});
  t.mock.method(db, 'execute', async sql => {
    if (sql.startsWith('INSERT INTO fee_categories')) throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY', sqlMessage: "Duplicate entry 'Tuition' for key 'fee_categories.uq_fee_category_name'" });
    return [[]];
  });
  await assert.rejects(model.createCategory({ name: 'Tuition' }, auth), { status: 409, message: /already exists/ });
});

test('a category rule cannot tighten while existing structures break it', async t => {
  const current = { id: 4, name: 'Hostel', description: null, icon: 'bed', requires_program: 0, allow_multiple_active: 1, status: 'active', structure_count: 3, active_count: 3 };
  let clash = true;
  let openAll = true;
  const ctx = setup(t, (sql) => {
    if (sql.includes('FROM fee_categories WHERE id = ? FOR UPDATE')) return [[category({ id: 4, name: 'Hostel' })]];
    if (sql.includes('GROUP BY academic_year_id, course_id HAVING COUNT(*) > 1')) return [clash ? [{ academic_year_id: 2 }] : []];
    if (sql.includes('course_id IS NULL LIMIT 1')) return [openAll ? [{ id: 8 }] : []];
    return [{}];
  });
  t.mock.method(db, 'execute', async sql => (sql.includes('FROM fee_categories c WHERE c.id = ?') ? [[current]] : [[]]));
  await assert.rejects(model.updateCategory(4, { allow_multiple_active: false }, auth), { status: 409, message: /several active structures/ });
  await assert.rejects(model.updateCategory(4, { requires_program: true }, auth), { status: 409, message: /apply to all programs/ });
  assert.equal(ctx.writes().length, 0);
  clash = false;
  openAll = false;
  await model.updateCategory(4, { allow_multiple_active: false, requires_program: true }, auth);
  assert.equal(ctx.writes().length, 1);
  assert.equal(ctx.audits[0].action, 'updated');
});

/* ---------- reads ---------- */
test('the list escapes wildcards, binds filters and understands the "all programs" filter', async t => {
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args) => { seen.push({ sql, args }); return sql.includes('COUNT(*)') ? [[{ total: 0 }]] : [[]]; });
  await model.list({ search: "100%_o'k", academic_year_id: '2', category_id: '1', course_id: '3', status: 'active', sortBy: 'amount', sortOrder: 'asc', page: '2', limit: '5' });
  const rows = seen[0];
  assert.doesNotMatch(rows.sql, /100%|o'k/);
  assert.deepEqual(rows.args, ['active', 2, 1, 3, "%100\\%\\_o'k%", "%100\\%\\_o'k%", "%100\\%\\_o'k%", "%100\\%\\_o'k%"]);
  assert.match(rows.sql, /ORDER BY current_amount ASC/);
  assert.match(rows.sql, /LIMIT 5 OFFSET 5/);

  seen.length = 0;
  await model.list({ course_id: 'all' });
  assert.match(seen[0].sql, /s\.course_id IS NULL/);
  assert.deepEqual(seen[0].args, []);
});

test('paging is capped, unknown sorts are ignored and bad status filters are dropped', async t => {
  const seen = [];
  t.mock.method(db, 'execute', async sql => { seen.push(sql); return sql.includes('COUNT(*)') ? [[{ total: 0 }]] : [[]]; });
  await model.list({ limit: '9999', page: '-3', sortBy: 'password; DROP TABLE x', status: 'weird' });
  assert.match(seen[0], /LIMIT 100 OFFSET 0/);
  assert.match(seen[0], /ORDER BY s\.created_at DESC/);
  assert.doesNotMatch(seen[0], /DROP TABLE/);
  assert.doesNotMatch(seen[0].split(' WHERE ')[1], /s\.status = \?/);
});

test('the current amount comes from the latest revision that has taken effect', async t => {
  const seen = [];
  t.mock.method(db, 'execute', async sql => { seen.push(sql); return sql.includes('COUNT(*)') ? [[{ total: 0 }]] : [[]]; });
  await model.list({});
  assert.match(seen[0], /r\.status = 'scheduled' AND r\.effective_from <= CURDATE\(\)/);
  assert.match(seen[0], /COALESCE\(\(SELECT r\.new_amount/);
});

test('results turn money and flags into numbers and booleans', async t => {
  t.mock.method(db, 'execute', async sql => {
    if (sql.includes('COUNT(*)')) return [[{ total: 1 }]];
    return [[{ id: 1, name: 'A', status: 'active', current_amount: '135000.00', base_amount: '125000.00', next_revision_amount: '150000.00', next_revision_on: '2028-07-01',
      not_started: 0, requires_program: 1, allow_multiple_active: 0 }]];
  });
  const result = await model.list({});
  assert.deepEqual([result.data[0].amount, result.data[0].base_amount, result.data[0].next_revision_amount], [135000, 125000, 150000]);
  assert.deepEqual([result.data[0].not_started, result.data[0].requires_program, result.data[0].allow_multiple_active], [false, true, false]);
  assert.equal('current_amount' in result.data[0], false);
});

test('revision lists filter by state and shape the cancel flag', async t => {
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args) => {
    seen.push({ sql, args });
    if (sql.includes('COUNT(*)')) return [[{ total: 1 }]];
    return [[{ id: 1, previous_amount: '100.00', new_amount: '110.00', state: 'upcoming', can_cancel: 1 }]];
  });
  const upcoming = await model.revisions({ state: 'upcoming', search: 'tuition', structure_id: '4' });
  assert.match(seen[0].sql, /r\.status = 'scheduled' AND r\.effective_from > CURDATE\(\)/);
  assert.deepEqual(seen[0].args, [4, '%tuition%', '%tuition%', '%tuition%']);
  assert.deepEqual([upcoming.data[0].new_amount, upcoming.data[0].can_cancel], [110, true]);
  seen.length = 0;
  await model.revisions({ state: 'cancelled' });
  assert.match(seen[0].sql, /r\.status = 'cancelled'/);
  seen.length = 0;
  await model.revisions({ state: 'applied' });
  assert.match(seen[0].sql, /effective_from <= CURDATE\(\)/);
});

test('reports bind the academic year and shape the numbers', async t => {
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args) => {
    seen.push({ sql, args });
    if (sql.includes('AVG(')) return [[{ total: '4', active: '3', draft: '1', archived: '0', average_active: '88500.456' }]];
    if (sql.includes('FROM fee_categories c LEFT JOIN')) return [[{ id: 1, name: 'Tuition', icon: 'school', total: '2', active: '1', active_value: '125000.00', lowest: '125000.00', highest: '125000.00' }]];
    return [[]];
  });
  const report = await model.reports({ academic_year_id: '2' });
  assert.equal(report.academic_year_id, 2);
  assert.deepEqual(report.totals, { total: 4, active: 3, draft: 1, archived: 0, average_active: 88500.46 });
  assert.deepEqual(report.by_category[0], { id: 1, name: 'Tuition', icon: 'school', total: 2, active: 1, active_value: 125000, lowest: 125000, highest: 125000 });
  assert.ok(seen.filter(call => call.args && call.args.length).every(call => call.args[0] === 2));
  const open = await model.reports({});
  assert.equal(open.academic_year_id, null);
});

test('a missing structure is a 404 and the summary returns plain numbers', async t => {
  t.mock.method(db, 'execute', async sql => {
    if (sql.includes('WHERE s.id = ?')) return [[]];
    if (sql.includes('FROM fee_structure_revisions r JOIN')) return [[{ total: '3' }]];
    return [[{ total: '18', active: '14', draft: '2', archived: '1' }]];
  });
  await assert.rejects(model.get(5), { status: 404 });
  assert.deepEqual(await model.summary(), { total: 18, active: 14, draft: 2, archived: 1, upcoming_revisions: 3 });
});
