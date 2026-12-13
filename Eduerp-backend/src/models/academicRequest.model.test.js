// Unit tests for the academic request rules. The database is fully mocked: nothing here touches MySQL.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const ActivityLog = require('./activityLog.model');
const model = require('./academicRequest.model');

const auth = { id: 5, name: 'Admin User', role: 'admin' };

function setup(t, handler) {
  const log = [];
  const connection = {
    beginTransaction: async () => log.push('begin'),
    commit: async () => log.push('commit'),
    rollback: async () => log.push('rollback'),
    release: () => log.push('release'),
    execute: async (sql, args = []) => { log.push({ sql, args }); return handler(sql, args); },
  };
  const audits = [];
  t.mock.method(db, 'getConnection', async () => connection);
  t.mock.method(ActivityLog, 'record', async event => { audits.push(event); });
  t.mock.method(db, 'execute', async sql => {
    if (sql.includes('WHERE r.id = ?')) return [[{ id: 1, status: 'approved', is_overdue: 0 }]];
    if (sql.includes('FROM academic_request_events')) return [[]];
    return [[]];
  });
  const sqlWrites = () => log.filter(item => typeof item === 'object' && /^(INSERT|UPDATE)/.test(item.sql.trim()));
  return { audits, writes: sqlWrites, events: () => sqlWrites().filter(item => item.sql.includes('academic_request_events')), flow: () => log.filter(item => typeof item === 'string') };
}

test('logging a request creates it, writes a "submitted" event and audits once', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM students s')) return [[{ id: 3, full_name: 'Ananya Kapoor' }]];
    if (sql.includes('FROM academic_request_types')) return [[{ id: 2, name: 'Leave Request', default_priority: 'high' }]];
    if (sql.includes('FROM academic_requests WHERE student_id')) return [[]];
    if (sql.startsWith('INSERT INTO academic_requests')) return [{ insertId: 428 }];
    return [{}];
  });
  await model.create({ student_id: 3, type_id: 2, subject: '  Medical leave ', description: ' fever ' }, auth);
  const insert = ctx.writes().find(item => item.sql.startsWith('INSERT INTO academic_requests'));
  assert.deepEqual(insert.args, [3, 2, 'Medical leave', 'fever', 'high', 5], 'priority falls back to the type default');
  assert.deepEqual(ctx.events().map(item => [item.args[0], item.args[1], item.args[3]]), [[428, 'submitted', 'pending']]);
  assert.deepEqual(ctx.flow(), ['begin', 'commit', 'release']);
  assert.equal(ctx.audits.length, 1);
  assert.equal(ctx.audits[0].module, 'academic-requests');
  assert.equal(ctx.audits[0].action, 'created');
  assert.match(ctx.audits[0].description, /REQ-0428/);
});

test('logging rejects bad input and ineligible students, types and duplicates without writing', async t => {
  let scenario = 'student';
  const ctx = setup(t, sql => {
    if (sql.includes('FROM students s')) return scenario === 'student' ? [[]] : [[{ id: 3, full_name: 'Ananya Kapoor' }]];
    if (sql.includes('FROM academic_request_types')) return scenario === 'type' ? [[]] : [[{ id: 2, name: 'Leave Request', default_priority: 'normal' }]];
    if (sql.includes('FROM academic_requests WHERE student_id')) return [[{ id: 12 }]];
    throw new Error('unexpected write: ' + sql);
  });
  await assert.rejects(model.create({ student_id: 3, type_id: 2, subject: 'Leave' }, auth), { status: 400, message: /not enrolled or active/ });
  scenario = 'type';
  await assert.rejects(model.create({ student_id: 3, type_id: 2, subject: 'Leave' }, auth), { status: 400, message: /not available/ });
  scenario = 'dup';
  await assert.rejects(model.create({ student_id: 3, type_id: 2, subject: 'Leave' }, auth), { status: 409, message: /already has an open Leave Request request \(REQ-0012\)/ });
  assert.equal(ctx.writes().length, 0);
  assert.equal(ctx.audits.length, 0);
  await assert.rejects(model.create({ type_id: 2, subject: 'Leave' }, auth), { status: 400, message: /Choose a student/ });
  await assert.rejects(model.create({ student_id: 3, subject: 'Leave' }, auth), { status: 400, message: /Choose a request type/ });
  await assert.rejects(model.create({ student_id: 3, type_id: 2, subject: 'ab' }, auth), { status: 400, message: /at least 3/ });
  await assert.rejects(model.create({ student_id: 3, type_id: 2, subject: 'Leave', priority: 'urgent' }, auth), { status: 400, message: /Priority/ });
  await assert.rejects(model.create({ student_id: 3, type_id: 2, subject: 'Leave', description: 'x'.repeat(2001) }, auth), { status: 400 });
});

test('approving records who decided and when, then writes an "approved" event', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM academic_requests WHERE id = ?')) return [[{ id: 7, status: 'under_review' }]];
    return [{}];
  });
  await model.transition(7, 'approve', ' ok ', auth);
  const update = ctx.writes().find(item => item.sql.startsWith('UPDATE academic_requests'));
  assert.match(update.sql, /decided_by = \?, decided_at = NOW\(\)/);
  assert.deepEqual(update.args, ['approved', 5, 'ok', 7]);
  assert.deepEqual(ctx.events().map(item => item.args.slice(0, 5)), [[7, 'approved', 'under_review', 'approved', 'ok']]);
  assert.equal(ctx.audits[0].action, 'updated');
});

test('rejecting needs a reason; a reason is not needed to approve, review or cancel', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM academic_requests WHERE id = ?')) return [[{ id: 7, status: 'pending' }]];
    return [{}];
  });
  await assert.rejects(model.transition(7, 'reject', '   ', auth), { status: 400, message: /reason for rejecting/ });
  assert.equal(ctx.writes().length, 0);
  await model.transition(7, 'reject', 'Incomplete documents', auth);
  await model.transition(7, 'approve', undefined, auth);
  await model.transition(7, 'review', null, auth);
  await model.transition(7, 'cancel', '', auth);
  await assert.rejects(model.transition(7, 'delete', '', auth), { status: 400 });
  await assert.rejects(model.transition(7, 'approve', 'x'.repeat(501), auth), { status: 400, message: /500/ });
});

test('marking under review keeps the request open and does not record a decision', async t => {
  const ctx = setup(t, sql => {
    if (sql.includes('FROM academic_requests WHERE id = ?')) return [[{ id: 7, status: 'pending' }]];
    return [{}];
  });
  await model.transition(7, 'review', null, auth);
  const update = ctx.writes().find(item => item.sql.startsWith('UPDATE academic_requests'));
  assert.match(update.sql, /SET status = 'under_review'/);
  assert.doesNotMatch(update.sql, /decided/);
});

test('a request that is already decided cannot be decided again', async t => {
  for (const status of ['approved', 'rejected', 'cancelled']) {
    const ctx = setup(t, sql => (sql.includes('FROM academic_requests WHERE id = ?') ? [[{ id: 7, status }]] : [{}]));
    for (const action of ['approve', 'reject', 'cancel', 'review']) {
      await assert.rejects(model.transition(7, action, 'because', auth), { status: 409, message: new RegExp(`already ${status}`) });
    }
    assert.equal(ctx.writes().length, 0, `${status}: nothing may be written`);
    assert.equal(ctx.audits.length, 0);
  }
});

test('only a pending request can be moved to under review', async t => {
  setup(t, sql => (sql.includes('FROM academic_requests WHERE id = ?') ? [[{ id: 7, status: 'under_review' }]] : [{}]));
  await assert.rejects(model.transition(7, 'review', null, auth), { status: 409, message: /already under review/ });
});

test('an unknown request is a 404', async t => {
  setup(t, sql => (sql.includes('FROM academic_requests WHERE id = ?') ? [[]] : [{}]));
  await assert.rejects(model.transition(99, 'approve', null, auth), { status: 404 });
});

test('request type validation covers name, icon, priority and target days', async t => {
  const calls = [];
  t.mock.method(ActivityLog, 'record', async event => { calls.push(event); });
  t.mock.method(db, 'execute', async (sql, args) => {
    if (sql.startsWith('INSERT INTO academic_request_types')) return [{ insertId: 9 }];
    if (sql.includes('FROM academic_request_types t WHERE t.id')) return [[{ id: 9, name: 'Fee Waiver', icon: 'receipt_long', default_priority: 'low', sla_days: 4, status: 'active', request_count: 0, open_count: 0 }]];
    return [[]];
  });
  const created = await model.createType({ name: ' Fee Waiver ', icon: 'receipt_long', default_priority: 'low', sla_days: '4' }, auth);
  assert.equal(created.id, 9);
  assert.equal(calls[0].action, 'created');
  await assert.rejects(model.createType({ name: 'x' }, auth), { status: 400, message: /at least 2/ });
  await assert.rejects(model.createType({ name: 'Fee Waiver', icon: 'rocket' }, auth), { status: 400, message: /icon/ });
  await assert.rejects(model.createType({ name: 'Fee Waiver', default_priority: 'urgent' }, auth), { status: 400, message: /priority/ });
  await assert.rejects(model.createType({ name: 'Fee Waiver', sla_days: 0 }, auth), { status: 400, message: /Target days/ });
  await assert.rejects(model.createType({ name: 'Fee Waiver', sla_days: 91 }, auth), { status: 400, message: /Target days/ });
  await assert.rejects(model.createType({ name: 'Fee Waiver', status: 'gone' }, auth), { status: 400, message: /Status/ });
});

test('a duplicate request type name becomes a 409', async t => {
  t.mock.method(ActivityLog, 'record', async () => {});
  t.mock.method(db, 'execute', async sql => {
    if (sql.startsWith('INSERT INTO academic_request_types')) throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' });
    return [[]];
  });
  await assert.rejects(model.createType({ name: 'Leave Request' }, auth), { status: 409, message: /already exists/ });
});

test('updating a type keeps unchanged fields and can switch it off', async t => {
  const writes = [];
  t.mock.method(ActivityLog, 'record', async () => {});
  t.mock.method(db, 'execute', async (sql, args) => {
    if (sql.startsWith('UPDATE academic_request_types')) { writes.push(args); return [{}]; }
    if (sql.includes('FROM academic_request_types t WHERE t.id')) return [[{ id: 4, name: 'Section Change', description: null, icon: 'swap_horiz', default_priority: 'normal', sla_days: 5, status: 'active', request_count: 3, open_count: 1 }]];
    return [[]];
  });
  await model.updateType(4, { status: 'inactive' }, auth);
  assert.deepEqual(writes[0], ['Section Change', null, 'swap_horiz', 'normal', 5, 'inactive', 5, 4]);
  await model.updateType(4, { sla_days: '' }, auth);
  assert.equal(writes[1][4], null, 'an empty target clears the limit');
});

test('the list excludes nothing by default, escapes wildcards and understands request numbers', async t => {
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args) => { seen.push({ sql, args }); return sql.includes('COUNT(*)') ? [[{ total: 0 }]] : [[]]; });
  await model.list({ search: 'REQ-0428', type_id: '2', department_id: '3', priority: 'high', status: 'pending', page: '2', limit: '5' });
  const rows = seen[0];
  assert.match(rows.sql, /r\.id = \?/);
  assert.match(rows.sql, /LIMIT 5 OFFSET 5/);
  assert.deepEqual(rows.args, ['pending', 'high', 2, 3, '%REQ-0428%', '%REQ-0428%', '%REQ-0428%', '%REQ-0428%', 428]);

  seen.length = 0;
  await model.list({ search: "100%_o'k" });
  assert.doesNotMatch(seen[0].sql, /100%|o'k/);
  assert.equal(seen[0].args[0], "%100\\%\\_o'k%");
  assert.doesNotMatch(seen[0].sql.split(' WHERE ')[1], /r\.status/, 'the inbox shows every status');
});

test('the approval queue only shows open requests, high priority and oldest first', async t => {
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args) => { seen.push({ sql, args }); return sql.includes('COUNT(*)') ? [[{ total: 0 }]] : [[]]; });
  await model.list({ status: 'approved' }, { queue: true });
  assert.match(seen[0].sql.split(' WHERE ')[1], /r\.status IN \('pending','under_review'\)/);
  assert.deepEqual(seen[0].args, [], 'a closed status cannot widen the queue');
  assert.match(seen[0].sql, /ORDER BY CASE r\.priority WHEN 'high' THEN 0/);
  seen.length = 0;
  await model.list({ status: 'under_review' }, { queue: true });
  assert.deepEqual(seen[0].args, ['under_review']);
});

test('paging is capped and bad values fall back', async t => {
  const seen = [];
  t.mock.method(db, 'execute', async sql => { seen.push(sql); return sql.includes('COUNT(*)') ? [[{ total: 0 }]] : [[]]; });
  await model.list({ limit: '9999', page: '-3' });
  assert.match(seen[0], /LIMIT 100 OFFSET 0/);
  await model.list({ limit: 'abc', page: 'x', sortBy: 'password; DROP TABLE x', sortOrder: 'sideways' });
  assert.match(seen[2], /LIMIT 10 OFFSET 0/);
  assert.match(seen[2], /ORDER BY r\.submitted_at DESC/, 'an unknown sort column is ignored');
  assert.doesNotMatch(seen[2], /DROP TABLE/);
});

test('reports reject a backwards date range and bind the dates', async t => {
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args) => {
    seen.push({ sql, args });
    if (sql.includes('AVG(')) return [[{ avg_hours: '5.26', overdue: '2' }]];
    return [[]];
  });
  await assert.rejects(model.reports({ from: '2027-03-10', to: '2027-03-01' }), { status: 400 });
  const report = await model.reports({ from: '2027-03-01', to: '2027-03-31' });
  assert.deepEqual(report.range, { from: '2027-03-01', to: '2027-03-31' });
  assert.equal(report.avg_decision_hours, 5.3);
  assert.equal(report.overdue_open, 2);
  assert.deepEqual(report.totals, { pending: 0, under_review: 0, approved: 0, rejected: 0, cancelled: 0 });
  assert.ok(seen.some(call => call.args.includes('2027-03-01') && call.args.includes('2027-03-31')));
  assert.equal((await model.reports({ from: 'not a date' })).range.from, null);
});
