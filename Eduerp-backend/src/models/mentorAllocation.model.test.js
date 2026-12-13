// Unit tests for the mentor allocation rules. The database is fully mocked: nothing here touches MySQL.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const ActivityLog = require('./activityLog.model');
const model = require('./mentorAllocation.model');

const auth = { id: 5, name: 'Admin User', role: 'admin' };

function fakeConnection(handler) {
  const log = [];
  return {
    log,
    beginTransaction: async () => log.push('begin'),
    commit: async () => log.push('commit'),
    rollback: async () => log.push('rollback'),
    release: () => log.push('release'),
    execute: async (sql, args = []) => { log.push({ sql, args }); return handler(sql, args); },
  };
}

function setup(t, handler) {
  const connection = fakeConnection(handler);
  const audits = [];
  t.mock.method(db, 'getConnection', async () => connection);
  t.mock.method(ActivityLog, 'record', async event => { audits.push(event); });
  t.mock.method(db, 'execute', async sql => {
    if (sql.includes('FROM mentor_allocations ma')) return [[{ id: 1, status: 'active', faculty_id: 9 }]];
    return [[]];
  });
  const writes = () => connection.log.filter(item => typeof item === 'object' && /^(INSERT|UPDATE)/.test(item.sql.trim()));
  const events = () => writes().filter(item => item.sql.includes('mentor_allocation_events'));
  return { connection, audits, writes, events, flow: () => connection.log.filter(item => typeof item === 'string') };
}

const mentorRow = (id = 9) => [[{ id, full_name: `Mentor ${id}`, faculty_code: `FAC${id}` }]];

test('allocating creates one allocation and one "allocated" event per student, then audits once', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM faculty f')) return mentorRow();
    if (sql.includes('FROM students s')) return [[{ id: 1, full_name: 'Aditi' }, { id: 2, full_name: 'Vivek' }]];
    if (sql.includes('FROM mentor_allocations x')) return [[]];
    if (sql.startsWith('INSERT INTO mentor_allocations')) return [{ insertId: ctx.next++ }];
    return [{}];
  });
  ctx.next = 10;
  const result = await model.create({ student_ids: [1, 2, 2], faculty_id: 9, status: 'pending', notes: ' guide ' }, auth);
  assert.deepEqual(result, { created: 2, ids: [10, 11] });
  const inserts = ctx.writes().filter(item => item.sql.startsWith('INSERT INTO mentor_allocations'));
  assert.equal(inserts.length, 2);
  assert.deepEqual(inserts[0].args, [1, 9, 'pending', 'guide', 5, 5]);
  assert.deepEqual(ctx.events().map(item => item.args.slice(0, 5)), [[10, 1, 9, null, 'allocated'], [11, 2, 9, null, 'allocated']]);
  assert.deepEqual(ctx.flow(), ['begin', 'commit', 'release']);
  assert.equal(ctx.audits.length, 1);
  assert.equal(ctx.audits[0].module, 'mentor-allocation');
  assert.equal(ctx.audits[0].action, 'linked');
  assert.equal(ctx.audits[0].entityId, null, 'a batch must not point at a single allocation');
});

test('allocating rejects ineligible mentors, ineligible students and open allocations without writing', async t => {
  let scenario = 'mentor';
  const ctx = setup(t, sql => {
    if (sql.includes('FROM faculty f')) return scenario === 'mentor' ? [[]] : mentorRow();
    if (sql.includes('FROM students s')) return scenario === 'student' ? [[{ id: 1, full_name: 'Aditi' }]] : [[{ id: 1, full_name: 'Aditi' }, { id: 2, full_name: 'Vivek' }]];
    if (sql.includes('FROM mentor_allocations x')) return [[{ student_id: 2 }]];
    throw new Error('unexpected write: ' + sql);
  });
  await assert.rejects(model.create({ student_ids: [1, 2], faculty_id: 9 }, auth), { status: 400, message: /not an active faculty/ });
  scenario = 'student';
  await assert.rejects(model.create({ student_ids: [1, 2], faculty_id: 9 }, auth), { status: 400, message: /not enrolled or active/ });
  scenario = 'open';
  await assert.rejects(model.create({ student_ids: [1, 2], faculty_id: 9 }, auth), { status: 409, message: /Vivek/ });
  assert.equal(ctx.writes().length, 0);
  assert.equal(ctx.audits.length, 0);
  await assert.rejects(model.create({ student_ids: [], faculty_id: 9 }, auth), { status: 400 });
  await assert.rejects(model.create({ student_ids: Array.from({ length: 201 }, (_, i) => i + 1), faculty_id: 9 }, auth), { status: 400 });
});

test('a duplicate-key error from the unique open-mentor index becomes a 409', async t => {
  setup(t, sql => {
    if (sql.includes('FROM faculty f')) return mentorRow();
    if (sql.includes('FROM students s')) return [[{ id: 1, full_name: 'Aditi' }]];
    if (sql.includes('FROM mentor_allocations x')) return [[]];
    if (sql.startsWith('INSERT INTO mentor_allocations')) throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
    return [{}];
  });
  await assert.rejects(model.create({ student_ids: [1], faculty_id: 9 }, auth), { status: 409 });
});

test('reassigning keeps the allocation and records who the previous mentor was', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM mentor_allocations WHERE id = ?')) return [[{ id: 1, student_id: 4, faculty_id: 7, status: 'active', notes: null }]];
    if (sql.includes('FROM faculty f')) return mentorRow(9);
    if (sql.includes('FROM students s')) return [[{ id: 4 }]];
    return [{}];
  });
  await model.update(1, { faculty_id: 9, notes: ' moved ' }, auth);
  const update = ctx.writes().find(item => item.sql.startsWith('UPDATE mentor_allocations'));
  assert.deepEqual(update.args, [9, 'moved', 5, 1]);
  assert.deepEqual(ctx.events().map(item => item.args.slice(0, 6)), [[1, 4, 9, 7, 'reassigned', 'moved']]);
  assert.equal(ctx.audits.length, 1);
});

test('editing only the notes, or the same mentor, adds no history event', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM mentor_allocations WHERE id = ?')) return [[{ id: 1, student_id: 4, faculty_id: 7, status: 'pending', notes: null }]];
    return [{}];
  });
  await model.update(1, { faculty_id: 7, notes: 'only a note' }, auth);
  assert.equal(ctx.events().length, 0);
  assert.equal(ctx.writes().length, 1);
  assert.equal(ctx.audits.length, 0);
});

test('ended allocations cannot be edited, activated or ended again', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM mentor_allocations WHERE id = ?')) return [[{ id: 1, student_id: 4, faculty_id: 7, status: 'ended', notes: null }]];
    return [{}];
  });
  await assert.rejects(model.update(1, { notes: 'x' }, auth), { status: 409 });
  await assert.rejects(model.activate(1, auth), { status: 409 });
  await assert.rejects(model.end(1, null, auth), { status: 409 });
  assert.equal(ctx.writes().length, 0);
});

test('only a pending allocation can be activated', async t => {
  let status = 'active';
  const ctx = setup(t, sql => {
    if (sql.includes('FROM mentor_allocations WHERE id = ?')) return [[{ id: 1, student_id: 4, faculty_id: 7, status, notes: null }]];
    if (sql.includes('FROM faculty f')) return mentorRow(7);
    if (sql.includes('FROM students s')) return [[{ id: 4 }]];
    return [{}];
  });
  await assert.rejects(model.activate(1, auth), { status: 409 });
  status = 'pending';
  await model.activate(1, auth);
  assert.match(ctx.writes()[0].sql, /SET status = 'active'/);
  assert.deepEqual(ctx.events().map(item => item.args[4]), ['activated']);
});

test('ending marks the row ended, keeps it, and records an "ended" event', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM mentor_allocations WHERE id = ?')) return [[{ id: 1, student_id: 4, faculty_id: 7, status: 'active', notes: null }]];
    return [{}];
  });
  await model.end(1, ' graduated ', auth);
  assert.match(ctx.writes()[0].sql, /SET status = 'ended', ended_on = GREATEST\(CURDATE\(\), allocated_on\)/);
  assert.doesNotMatch(ctx.writes().map(item => item.sql).join(' '), /DELETE/);
  assert.deepEqual(ctx.events().map(item => [item.args[4], item.args[5]]), [['ended', 'graduated']]);
  assert.equal(ctx.audits[0].action, 'unlinked');
});

test('bulk change refuses a selection that contains an ended allocation and writes nothing', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM faculty f')) return mentorRow(9);
    if (sql.includes('FROM mentor_allocations WHERE id IN')) return [[{ id: 1, student_id: 4, faculty_id: 7, status: 'active' }, { id: 2, student_id: 5, faculty_id: 7, status: 'ended' }]];
    return [{}];
  });
  await assert.rejects(model.bulk({ action: 'reassign', allocation_ids: [1, 2], faculty_id: 9 }, auth), { status: 409 });
  assert.equal(ctx.writes().length, 0);
  await assert.rejects(model.bulk({ action: 'reassign', allocation_ids: [], faculty_id: 9 }, auth), { status: 400 });
  await assert.rejects(model.bulk({ action: 'delete', allocation_ids: [1] }, auth), { status: 400 });
});

test('bulk reassign skips rows that already have that mentor and logs the rest', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM faculty f')) return mentorRow(9);
    if (sql.includes('FROM mentor_allocations WHERE id IN')) return [[{ id: 1, student_id: 4, faculty_id: 9, status: 'active' }, { id: 2, student_id: 5, faculty_id: 7, status: 'pending' }]];
    if (sql.includes('FROM students s')) return [[{ id: 5 }]];
    return [{}];
  });
  const result = await model.bulk({ action: 'reassign', allocation_ids: [1, 2], faculty_id: 9 }, auth);
  assert.deepEqual(result, { changed: 1 });
  assert.deepEqual(ctx.events().map(item => item.args.slice(0, 5)), [[2, 5, 9, 7, 'reassigned']]);
});

test('bulk end closes every selected allocation', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM mentor_allocations WHERE id IN')) return [[{ id: 1, student_id: 4, faculty_id: 7, status: 'active' }, { id: 2, student_id: 5, faculty_id: 7, status: 'pending' }]];
    return [{}];
  });
  assert.deepEqual(await model.bulk({ action: 'end', allocation_ids: [1, 2] }, auth), { changed: 2 });
  assert.deepEqual(ctx.events().map(item => item.args[4]), ['ended', 'ended']);
});

test('list and mentor search escape LIKE wildcards and never inline user text', async t => {
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args) => { seen.push({ sql, args }); return sql.includes('COUNT(*)') ? [[{ total: 0 }]] : [[]]; });
  await model.list({ search: "100%_o'k", limit: '5', page: '3' });
  await model.mentors({ search: '\\', department_id: '2' });
  await model.availableStudents({ search: '%' });
  for (const call of seen) assert.doesNotMatch(call.sql, /100%|o'k/);
  assert.equal(seen[0].args[0], "%100\\%\\_o'k%");
  assert.match(seen[0].sql, /LIMIT 5 OFFSET 10/);
  assert.equal(seen.find(call => call.sql.includes('FROM faculty f')).args[0], '%\\\\%');
});

test('page size is capped and bad paging falls back to safe values', async t => {
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args) => { seen.push(sql); return sql.includes('COUNT(*)') ? [[{ total: 0 }]] : [[]]; });
  await model.list({ limit: '9999', page: '-4' });
  assert.match(seen[0], /LIMIT 100 OFFSET 0/);
  await model.list({ limit: 'abc', page: 'x' });
  assert.match(seen[2], /LIMIT 10 OFFSET 0/);
});

test('a single-student allocation points its audit entry at that allocation', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM faculty f')) return mentorRow();
    if (sql.includes('FROM students s')) return [[{ id: 1, full_name: 'Aditi' }]];
    if (sql.includes('FROM mentor_allocations x')) return [[]];
    if (sql.startsWith('INSERT INTO mentor_allocations')) return [{ insertId: 42 }];
    return [{}];
  });
  await model.create({ student_ids: [1], faculty_id: 9 }, auth);
  assert.equal(ctx.audits[0].entityId, 42);
});

test('activating re-checks the mentor and the student and writes nothing when either is ineligible', async t => {
  let mentorOk = false;
  let studentOk = true;
  const ctx = setup(t, sql => {
    if (sql.includes('FROM mentor_allocations WHERE id = ?')) return [[{ id: 1, student_id: 4, faculty_id: 7, status: 'pending', notes: null }]];
    if (sql.includes('FROM faculty f')) return mentorOk ? mentorRow(7) : [[]];
    if (sql.includes('FROM students s')) return studentOk ? [[{ id: 4 }]] : [[]];
    return [{}];
  });
  await assert.rejects(model.activate(1, auth), { status: 409, message: /mentor is no longer an active faculty member/ });
  mentorOk = true;
  studentOk = false;
  await assert.rejects(model.activate(1, auth), { status: 409, message: /student is no longer enrolled/ });
  assert.equal(ctx.writes().length, 0);
});

test('changing the mentor re-checks that the student is still enrolled', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM mentor_allocations WHERE id = ?')) return [[{ id: 1, student_id: 4, faculty_id: 7, status: 'active', notes: null }]];
    if (sql.includes('FROM faculty f')) return mentorRow(9);
    if (sql.includes('FROM students s')) return [[]];
    return [{}];
  });
  await assert.rejects(model.update(1, { faculty_id: 9 }, auth), { status: 409, message: /no longer enrolled/ });
  assert.equal(ctx.writes().length, 0);
});

test('a bulk mentor change re-checks students, but a bulk end never blocks', async t => {
  let studentsOk = false;
  const ctx = setup(t, sql => {
    if (sql.includes('FROM faculty f')) return mentorRow(9);
    if (sql.includes('FROM mentor_allocations WHERE id IN')) return [[{ id: 1, student_id: 4, faculty_id: 7, status: 'active' }, { id: 2, student_id: 5, faculty_id: 7, status: 'active' }]];
    if (sql.includes('FROM students s')) return studentsOk ? [[{ id: 4 }, { id: 5 }]] : [[{ id: 4 }]];
    return [{}];
  });
  await assert.rejects(model.bulk({ action: 'reassign', allocation_ids: [1, 2], faculty_id: 9 }, auth), { status: 409, message: /no longer enrolled/ });
  assert.equal(ctx.writes().length, 0);
  assert.deepEqual(await model.bulk({ action: 'end', allocation_ids: [1, 2] }, auth), { changed: 2 });
});

test('the optional mentee limit blocks allocating, reassigning and bulk changes past the cap', async t => {
  const original = process.env.MENTOR_MAX_MENTEES;
  t.after(() => { if (original === undefined) delete process.env.MENTOR_MAX_MENTEES; else process.env.MENTOR_MAX_MENTEES = original; });
  let openCount = 2;
  const ctx = setup(t, (sql, args) => {
    if (sql.includes('FROM mentor_allocations WHERE id IN')) return [[{ id: 1, student_id: 4, faculty_id: 7, status: 'active' }, { id: 2, student_id: 5, faculty_id: 7, status: 'active' }]];
    if (sql.includes('FROM mentor_allocations WHERE id = ?')) return [[{ id: 1, student_id: 4, faculty_id: 7, status: 'active', notes: null }]];
    if (sql.includes('open_count')) return [[{ open_count: openCount }]];
    if (sql.includes('FROM mentor_allocations x')) return [[]];
    if (sql.includes('FROM faculty f')) return mentorRow(9);
    if (sql.includes('FROM students s')) return [args.map(id => ({ id, full_name: `Student ${id}` }))];
    if (sql.startsWith('INSERT INTO mentor_allocations')) return [{ insertId: 1 }];
    return [{}];
  });

  delete process.env.MENTOR_MAX_MENTEES;
  assert.equal((await model.options()).max_mentees, null);
  await model.create({ student_ids: [1, 2], faculty_id: 9 }, auth);
  assert.equal(ctx.connection.log.some(item => typeof item === 'object' && item.sql.includes('open_count')), false, 'no limit means no counting query');

  process.env.MENTOR_MAX_MENTEES = '3';
  assert.equal((await model.options()).max_mentees, 3);
  const before = ctx.writes().length;
  await assert.rejects(model.create({ student_ids: [1, 2], faculty_id: 9 }, auth), { status: 409, message: /at most 3 students and already has 2/ });
  await assert.rejects(model.bulk({ action: 'reassign', allocation_ids: [1, 2], faculty_id: 9 }, auth), { status: 409, message: /at most 3/ });
  openCount = 3;
  await assert.rejects(model.update(1, { faculty_id: 9 }, auth), { status: 409, message: /at most 3 students and already has 3/ });
  assert.equal(ctx.writes().length, before, 'nothing may be written once the cap blocks the change');

  openCount = 0;
  assert.deepEqual((await model.create({ student_ids: [1, 2], faculty_id: 9 }, auth)).created, 2);
  process.env.MENTOR_MAX_MENTEES = 'abc';
  assert.equal((await model.options()).max_mentees, null, 'a bad value means no limit');
});