const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const attendance = require('./attendance.model');

const run = async (auth, opts = {}) => {
  const calls = [];
  const mock = async (sql, params) => {
    if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) return [[{ ok: 1 }]];
    calls.push({ sql, params });
    return [[{ total: 0 }]];
  };
  return { calls, mock, auth, opts };
};

test('student session list is scoped to the signed-in user and capped at today (IST)', async t => {
  const ctx = await run({ id: 42, role: 'student' });
  t.mock.method(db, 'execute', ctx.mock);
  await attendance.list(ctx.auth, {});
  const q = ctx.calls.find(c => /FROM[\s\S]*attendance_records/.test(c.sql) && /LIMIT/.test(c.sql));
  assert.ok(q, 'list query ran');
  assert.match(q.sql, /st\.identity_id=\(SELECT identity_id FROM users WHERE id=\?\)/);
  assert.match(q.sql, /sess\.session_date<=DATE\(UTC_TIMESTAMP\(\) \+ INTERVAL 330 MINUTE\)/);
  assert.equal(q.params[0], 42);
  assert.ok(!q.params.includes(7), 'a requested student_id is not trusted for scope');
});

test('a student cannot widen scope by passing another student_id', async t => {
  const ctx = await run({ id: 42, role: 'student' });
  t.mock.method(db, 'execute', ctx.mock);
  await attendance.list(ctx.auth, { student_id: 99 });
  const q = ctx.calls.find(c => /LIMIT/.test(c.sql));
  assert.match(q.sql, /st\.identity_id=\(SELECT identity_id FROM users WHERE id=\?\)/);
  assert.match(q.sql, /st\.id=\?/, 'extra filter only narrows');
});

test('the date cap is not applied to faculty lists', async t => {
  const ctx = await run({ id: 5, role: 'faculty' });
  t.mock.method(db, 'execute', ctx.mock);
  await attendance.list(ctx.auth, {});
  const q = ctx.calls.find(c => /LIMIT/.test(c.sql));
  assert.doesNotMatch(q.sql, /INTERVAL 330 MINUTE/);
});

test('the student dashboard refuses non-students', async () => {
  await assert.rejects(() => attendance.studentDashboard({ id: 1, role: 'faculty' }), err => err.status === 403 || /Forbidden/.test(err.message));
});
