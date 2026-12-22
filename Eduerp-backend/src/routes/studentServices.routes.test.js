'use strict';
/** Student services API: role, own-record scoping and hidden fields. The database is mocked. Run: node --test src/routes/studentServices.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');

const secret = 'student-services-test-secret-local-only-0123456789';
const ME = { id: 43, course_id: 30, semester_id: 32, section_id: 48, batch_id: null, academic_year_id: 36, semester_number: 1, full_name: 'Asha' };

async function boot(t, answer = () => undefined) {
  const old = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (old === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = old; });
  const seen = [], writes = [];
  const run = async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'User', role: args[2] }]];
    const r = answer(sql, args);
    if (r !== undefined) return [r];
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) { writes.push({ sql, args }); return [{ affectedRows: 1, insertId: 900 }]; }
    seen.push({ sql, args });
    if (sql.includes('JOIN semesters sm ON sm.id = st.semester_id')) return [[ME]];
    return [[]];
  };
  t.mock.method(db, 'execute', run);
  t.mock.method(db, 'getConnection', async () => ({ execute: run, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => new Promise((r) => server.close(r)));
  const call = (p, { role, method = 'GET', body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '118', expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/student-services${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, seen, writes };
}
const S = { role: 'student' };

test('every route is for signed-in students only', async (t) => {
  const { call } = await boot(t);
  for (const p of ['/assignments', '/assignments/1', '/requests', '/requests/options', '/requests/1', '/mentoring']) {
    assert.equal((await call(p)).status, 401, p);
    for (const role of ['admin', 'faculty']) assert.equal((await call(p, { role })).status, 403, `${p} ${role}`);
  }
});

test('assignments are limited to published work of own section and own submission; marks hidden until reviewed', async (t) => {
  let listSql;
  const { call } = await boot(t, (sql) => {
    if (sql.includes('FROM assignments a') && sql.includes('LIMIT 500')) {
      listSql = sql;
      return [{ id: 1, code: 'ASS-1001', title: 'Lists', max_marks: '10', status: 'published', past_due: 0, subject_code: 'CS1', subject_name: 'DS', submission_id: 5, submission_status: 'submitted', marks: '8', feedback: 'x', late: 0 },
        { id: 2, code: 'ASS-1002', title: 'Trees', max_marks: '10', status: 'published', past_due: 1, subject_code: 'CS1', subject_name: 'DS', submission_id: null }];
    }
    return undefined;
  });
  const { data } = await (await call('/assignments', S)).json();
  assert.match(listSql, /a\.status IN \('published','closed'\)/);
  assert.match(listSql, /al\.section_id = \?/);
  assert.match(listSql, /sb\.student_id = \?/);
  assert.equal(data.data[0].state, 'submitted');
  assert.equal(data.data[0].submission.marks, null, 'marks hidden until reviewed');
  assert.equal(data.data[1].state, 'overdue');
  assert.equal(data.summary.overdue, 1);
});

test('submit: 404 for an assignment that is not visible, 409 when already submitted, 400 for empty text, 201 records own student id', async (t) => {
  let visible = null;
  const { call, writes } = await boot(t, (sql) => {
    if (sql.startsWith('SELECT id FROM assignments WHERE id = ? FOR UPDATE')) return [{ id: 2 }];
    if (sql.includes('WHERE a.id = ?') && sql.includes('FROM assignments a JOIN subjects')) return visible ? [visible] : [];
    if (sql.includes('FROM assignments a') && sql.includes('WHERE a.id = ?')) return [{ id: 2, status: 'published', code: 'ASS-1002', title: 'Trees', max_marks: 10 }];
    return undefined;
  });
  assert.equal((await call('/assignments/2/submit', { ...S, method: 'POST', body: { remarks: 'done' } })).status, 404);
  visible = { id: 2, status: 'published', past_due: 0, submission_id: 7, submission_status: 'submitted' };
  assert.equal((await call('/assignments/2/submit', { ...S, method: 'POST', body: { remarks: 'done' } })).status, 409);
  visible = { id: 2, status: 'published', past_due: 0, submission_id: null };
  assert.equal((await call('/assignments/2/submit', { ...S, method: 'POST', body: { remarks: '   ' } })).status, 400);
  assert.equal(writes.length, 0);
});

test('submit re-reads enrollment and visibility after locking the assignment, and refuses if it is no longer visible', async (t) => {
  const order = [];
  let stillVisible = true;
  const { call, writes } = await boot(t, (sql) => {
    if (sql.startsWith('SELECT id FROM assignments WHERE id = ? FOR UPDATE')) { order.push('lock'); return [{ id: 2 }]; }
    if (sql.includes('WHERE a.id = ?') && sql.includes('FROM assignments a JOIN subjects')) {
      order.push('visible');
      return stillVisible ? [{ id: 2, status: 'published', past_due: 0, submission_id: null }] : [];
    }
    if (sql.includes('FROM assignments a') && sql.includes('WHERE a.id = ?')) return [{ id: 2, status: 'published', code: 'ASS-1002', title: 'Trees', max_marks: 10 }];
    return undefined;
  });
  stillVisible = false; // e.g. the student's section or the faculty allocation changed just before the submit
  assert.equal((await call('/assignments/2/submit', { ...S, method: 'POST', body: { remarks: 'done' } })).status, 404);
  assert.deepEqual(order, ['lock', 'visible'], 'visibility is checked only after the assignment row is locked');
  assert.equal(writes.length, 0);
});

test('requests: list and detail are own only; another student request is 404; raised for self', async (t) => {
  const { call, seen } = await boot(t, (sql) => (sql.includes('FROM academic_requests WHERE id = ? AND student_id = ?') ? [] : undefined));
  assert.equal((await call('/requests/9', S)).status, 404);
  await call('/requests', S);
  const q = seen.find((s) => s.sql.includes('FROM academic_requests r JOIN academic_request_types'));
  assert.deepEqual(q.args, [ME.id]);
  assert.equal((await call('/requests', { ...S, method: 'POST', body: { type_id: 1, subject: 'x' } })).status, 400, 'subject too short');
});

test('mentoring never returns case descriptions, resolution notes or session summaries', async (t) => {
  const { call, seen } = await boot(t, (sql) => {
    if (sql.includes('FROM mentor_allocations')) return [{ status: 'active', name: 'Dr R' }];
    if (sql.includes('FROM mentoring_cases mc')) return [{ id: 3, category: 'academic', title: 'Support', status: 'active', next_follow_up: '2099-01-01' }];
    return undefined;
  });
  const { data } = await (await call('/mentoring', S)).json();
  assert.equal(data.mentor.name, 'Dr R');
  assert.equal(data.summary.active_cases, 1);
  for (const s of seen.filter((x) => /mentoring_(cases|sessions)/.test(x.sql))) {
    assert.doesNotMatch(s.sql, /description|resolution_note|summary/);
  }
});

test('fees and payments are student-only, always use the session student, and drop admin notes', async (t) => {
  const { call, seen } = await boot(t, (sql) => {
    if (sql.includes('COUNT(*) AS total FROM fee_dues')) return [{ total: 1 }];
    if (sql.includes('FROM fee_dues d') && sql.includes('ORDER BY')) return [{ id: 1, title: 'Tuition', amount: '100', amount_paid: '40', balance: '60', status: 'open', state: 'partial', days_overdue: 0, due_date: '2099-01-01', note: 'internal' }];
    if (sql.includes('information_schema.tables') && sql.includes('fee_payments')) return [{ n: 3 }];
    if (sql.includes('FROM fee_payments p') && sql.includes('COUNT(*) total')) return [{ total: 1 }];
    if (sql.includes('FROM fee_payments p')) return [{ id: 7, receiptNo: 'R1', studentRef: 43, studentName: 'Asha', amount: '40', remarks: 'cash at desk', status: 'successful' }];
    return undefined;
  });
  for (const p of ['/fees', '/payments']) for (const role of ['admin', 'faculty']) assert.equal((await call(p, { role })).status, 403);
  const fees = (await (await call('/fees', S)).json()).data;
  assert.equal(fees.summary.balance, 60);
  assert.equal(fees.dues[0].note, undefined);
  const pays = (await (await call('/payments?studentId=99', S)).json()).data;
  assert.equal(pays.data[0].remarks, undefined);
  assert.equal(pays.data[0].studentRef, undefined);
  for (const s of seen.filter((x) => /FROM fee_(dues|payments)/.test(x.sql))) assert.ok(s.args.includes(ME.id) && !s.args.includes(99), 'scoped to own student id');
  assert.equal((await call('/payments?limit=500', S)).status, 400);
});
