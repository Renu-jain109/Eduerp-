'use strict';
/**
 * Faculty Examinations API: auth, ownership, validation, paper workflow and confidentiality.
 * The database is mocked (an in-memory fake answers the model's queries). Run: node --test src/routes/facultyExaminations.routes.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const ActivityLog = require('../models/activityLog.model');
const M = require('../models/facultyExaminations.model');

const secret = 'faculty-exams-test-secret-local-only-0123456789';
// user 5 -> faculty 9 (allocated to course subject 30). user 6 -> faculty 10 (allocated to nothing).
const FACULTY = { 5: 9, 6: 10 };
const ALLOC = { 9: [30] };

function fakeDb() {
  const s = { questions: [], papers: [], pq: [], events: [], nextQ: 1, nextP: 1, examStatus: 'scheduled', maxMarks: 10 };
  const exec = async (sql, a = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(a[1]), full_name: 'User', role: a[2] }]];
    if (sql.includes('FROM faculty f JOIN users u')) return [FACULTY[a[0]] ? [{ id: FACULTY[a[0]] }] : []];
    if (sql.includes('FROM subject_allocations a WHERE a.faculty_id = ? AND a.course_subject_id')) return [(ALLOC[a[0]] || []).includes(Number(a[1])) ? [{ id: 1 }] : []];
    if (sql.includes('FROM examination_schedules es JOIN examinations e ON e.id = es.examination_id\n     WHERE es.id = ? AND EXISTS')) {
      return [Number(a[0]) === 70 && (ALLOC[a[1]] || []).includes(30) ? [{ id: 70, course_subject_id: 30, max_marks: s.maxMarks, status: s.examStatus }] : []];
    }
    if (sql.startsWith('SELECT es.max_marks, es.course_subject_id, e.status')) return [[{ max_marks: s.maxMarks, course_subject_id: 30, status: s.examStatus }]];
    if (sql.startsWith('SELECT course_subject_id FROM examination_schedules')) return [[{ course_subject_id: 30 }]];
    // questions
    if (sql.startsWith('INSERT INTO exam_questions')) {
      const q = { id: s.nextQ++, owner_faculty_id: a[0], course_subject_id: a[1], unit_id: a[2], topic_id: a[3], question_type: a[4], question_text: a[5],
        options: a[6], answer_key: a[7], guidance: a[8], marks: a[9], difficulty: a[10], status: a[11] };
      s.questions.push(q); return [{ insertId: q.id }];
    }
    if (sql.includes('FROM exam_questions q JOIN course_subjects') && sql.includes('WHERE q.id = ? AND q.owner_faculty_id = ?')) {
      return [s.questions.filter((q) => q.id === Number(a[0]) && q.owner_faculty_id === a[1])];
    }
    if (sql.startsWith('SELECT * FROM exam_questions WHERE id = ?')) return [s.questions.filter((q) => q.id === Number(a[0]) && q.owner_faculty_id === a[1])];
    if (sql.startsWith('SELECT id, status, question_text FROM exam_questions')) return [s.questions.filter((q) => q.id === Number(a[0]) && q.owner_faculty_id === a[1])];
    if (sql.includes('FROM exam_paper_questions pq JOIN exam_question_papers p ON p.id = pq.paper_id')) {
      return [s.pq.filter((x) => x.question_id === Number(a[0]) && a.slice(1).includes(s.papers.find((p) => p.id === x.paper_id)?.status))];
    }
    if (sql.startsWith('SELECT paper_id FROM exam_paper_questions WHERE question_id')) return [s.pq.filter((x) => x.question_id === Number(a[0]))];
    if (sql.startsWith('UPDATE exam_questions SET course_subject_id')) {
      const q = s.questions.find((x) => x.id === a[12]); Object.assign(q, { question_text: a[4], answer_key: a[7], marks: a[9], status: a[11] }); return [{ affectedRows: 1 }];
    }
    if (sql.startsWith('DELETE FROM exam_questions')) { s.questions = s.questions.filter((q) => q.id !== Number(a[0])); return [{ affectedRows: 1 }]; }
    if (sql.startsWith('SELECT id FROM exam_questions WHERE owner_faculty_id')) {
      const ids = a.slice(2).map(Number); return [s.questions.filter((q) => q.owner_faculty_id === a[0] && q.course_subject_id === a[1] && ids.includes(q.id))];
    }
    if (sql.startsWith("UPDATE exam_questions q JOIN exam_paper_questions")) {
      for (const x of s.pq.filter((p) => p.paper_id === Number(a[0]))) s.questions.find((q) => q.id === x.question_id).status = 'locked'; return [{ affectedRows: 1 }];
    }
    // papers
    if (sql.startsWith('SELECT id FROM exam_question_papers WHERE schedule_id')) return [s.papers.filter((p) => p.schedule_id === a[0] && p.owner_faculty_id === a[1])];
    if (sql.startsWith('INSERT INTO exam_question_papers')) {
      const p = { id: s.nextP++, schedule_id: a[0], owner_faculty_id: a[1], title: a[2], status: 'draft', version: 1, submitted_at: null };
      s.papers.push(p); return [{ insertId: p.id }];
    }
    if (sql.startsWith('SELECT * FROM exam_question_papers WHERE id = ?')) {
      return [s.papers.filter((p) => p.id === Number(a[0]) && (a.length < 2 || p.owner_faculty_id === a[1]))];
    }
    if (sql.includes('FROM exam_question_papers p JOIN examination_schedules es') && sql.includes('WHERE p.id = ?')) {
      return [s.papers.filter((p) => p.id === Number(a[0]) && (a.length < 2 || p.owner_faculty_id === a[1]))
        .map((p) => ({ ...p, course_subject_id: 30, max_marks: s.maxMarks, duration_minutes: 180, question_count: 0, question_marks: 0 }))];
    }
    if (sql.includes('FROM exam_paper_questions pq JOIN exam_questions q ON q.id = pq.question_id') && sql.includes('pq.section_label')) {
      return [s.pq.filter((x) => x.paper_id === Number(a[0])).map((x) => ({ ...s.questions.find((q) => q.id === x.question_id), section_label: x.label, sort_order: x.order }))];
    }
    if (sql.startsWith('DELETE FROM exam_paper_questions')) { s.pq = s.pq.filter((x) => x.paper_id !== Number(a[0])); return [{ affectedRows: 1 }]; }
    if (sql.startsWith('INSERT INTO exam_paper_questions')) { s.pq.push({ paper_id: Number(a[0]), question_id: a[1], label: a[2], order: a[3] }); return [{ affectedRows: 1 }]; }
    if (sql.startsWith("UPDATE exam_question_papers SET status = 'submitted'")) { Object.assign(s.papers.find((p) => p.id === Number(a[1])), { status: 'submitted', version: a[0], submitted_at: 'now' }); return [{}]; }
    if (sql.startsWith('UPDATE exam_question_papers SET status = ?, reviewer_comment')) { s.papers.find((p) => p.id === Number(a[3])).status = a[0]; return [{}]; }
    if (sql.startsWith('UPDATE exam_question_papers SET')) return [{ affectedRows: 1 }];
    if (sql.startsWith('INSERT INTO exam_paper_events')) { s.events.push({ paper: a[0], action: a[1], to: a[3] }); return [{ insertId: 1 }]; }
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return [{ affectedRows: 1, insertId: 1 }];
    return [[]];
  };
  return { s, exec };
}

async function boot(t) {
  const original = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (original === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = original; });
  const { s, exec } = fakeDb();
  t.mock.method(db, 'execute', exec);
  t.mock.method(db, 'getConnection', async () => ({ beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {}, execute: exec }));
  t.mock.method(ActivityLog, 'recordInTransaction', async () => {});
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => new Promise((r) => server.close(r)));
  const call = async (p, { role = 'faculty', sub = '5', method = 'GET', body, anon = false } = {}) => {
    const headers = { 'content-type': 'application/json', origin: 'http://localhost:4200' };
    if (!anon) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: sub, expiresIn: '1h' });
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/faculty-examinations${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
  return { s, call };
}

const MCQ = { course_subject_id: 30, question_type: 'mcq', question_text: 'Which normal form removes partial dependency?', options: ['1NF', '2NF', '3NF', 'BCNF'], answer_key: '1', marks: 4, difficulty: 'medium', status: 'ready' };
const LONG = { course_subject_id: 30, question_type: 'long_answer', question_text: 'Explain transaction isolation levels.', answer_key: 'Cover the four levels.', marks: 6, status: 'ready' };

test('faculty workspace needs a faculty session; students and admins are refused', async (t) => {
  const { call } = await boot(t);
  for (const p of ['/summary', '/schedule', '/duties', '/questions', '/questions/1', '/papers', '/papers/1', '/paper-targets']) {
    assert.equal((await call(p, { anon: true })).status, 401, `${p} anonymous`);
    assert.equal((await call(p, { role: 'student' })).status, 403, `${p} as student`);
    assert.equal((await call(p, { role: 'admin' })).status, 403, `${p} as admin`);
  }
});

test('paper review is admin-only; faculty cannot approve their own paper', async (t) => {
  const { call } = await boot(t);
  assert.equal((await call('/review/papers', { role: 'faculty' })).status, 403);
  assert.equal((await call('/review/papers/1', { role: 'faculty', method: 'POST', body: { action: 'approve' } })).status, 403);
  assert.equal((await call('/review/papers/1', { role: 'student', method: 'POST', body: { action: 'approve' } })).status, 403);
});

test('questions only for allocated subjects, with type-specific validation', async (t) => {
  const { call, s } = await boot(t);
  assert.equal((await call('/questions', { method: 'POST', body: { ...MCQ, course_subject_id: 31 } })).status, 403);
  assert.equal((await call('/questions', { method: 'POST', body: { ...MCQ, answer_key: '7' } })).status, 400);
  assert.equal((await call('/questions', { method: 'POST', body: { ...MCQ, options: ['A'] } })).status, 400);
  assert.equal((await call('/questions', { method: 'POST', body: { ...MCQ, options: ['A', 'a'], answer_key: '0' } })).status, 400);
  assert.equal((await call('/questions', { method: 'POST', body: { ...MCQ, question_type: 'true_false', options: null, answer_key: 'maybe' } })).status, 400);
  assert.equal((await call('/questions', { method: 'POST', body: { ...LONG, answer_key: null } })).status, 400, 'ready long answer needs a marking guide');
  assert.equal((await call('/questions', { method: 'POST', body: { ...MCQ, marks: 0 } })).status, 400);
  assert.equal(s.questions.length, 0);
  const ok = await call('/questions', { method: 'POST', body: MCQ });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.data.answer_key, '1', 'owner sees the answer key');
  assert.deepEqual(ok.json.data.options, ['1NF', '2NF', '3NF', 'BCNF']);
});

test('another faculty member cannot read, edit or delete my question', async (t) => {
  const { call } = await boot(t);
  const q = (await call('/questions', { method: 'POST', body: MCQ })).json.data;
  assert.equal((await call(`/questions/${q.id}`, { sub: '6' })).status, 404);
  assert.equal((await call(`/questions/${q.id}`, { sub: '6', method: 'PATCH', body: { question_text: 'Changed by someone else' } })).status, 404);
  assert.equal((await call(`/questions/${q.id}`, { sub: '6', method: 'DELETE' })).status, 404);
});

test('only draft questions can be deleted', async (t) => {
  const { call } = await boot(t);
  const ready = (await call('/questions', { method: 'POST', body: MCQ })).json.data;
  assert.equal((await call(`/questions/${ready.id}`, { method: 'DELETE' })).status, 409);
  const draft = (await call('/questions', { method: 'POST', body: { ...MCQ, status: 'draft', question_text: 'Draft question text here' } })).json.data;
  assert.equal((await call(`/questions/${draft.id}`, { method: 'DELETE' })).status, 200);
});

test('paper workflow: create, validate marks, reject duplicates, submit, lock and review', async (t) => {
  const { call, s } = await boot(t);
  const q1 = (await call('/questions', { method: 'POST', body: MCQ })).json.data;
  const q2 = (await call('/questions', { method: 'POST', body: LONG })).json.data;
  assert.equal((await call('/papers', { method: 'POST', body: { schedule_id: 71, title: 'Not mine' } })).status, 404, 'unallocated exam');
  const p = (await call('/papers', { method: 'POST', body: { schedule_id: 70, title: 'DBMS Mid Term' } }));
  assert.equal(p.status, 201);
  const pid = p.json.data.id;
  assert.equal((await call('/papers', { method: 'POST', body: { schedule_id: 70, title: 'Again' } })).status, 409, 'one paper per exam');
  assert.equal((await call(`/papers/${pid}`, { method: 'PATCH', body: { questions: [{ question_id: q1.id }, { question_id: q1.id }] } })).status, 400, 'duplicate question');
  assert.equal((await call(`/papers/${pid}`, { method: 'PATCH', body: { questions: [{ question_id: 999 }] } })).status, 400, 'foreign question');

  assert.equal((await call(`/papers/${pid}`, { method: 'PATCH', body: { questions: [{ question_id: q1.id, section_label: 'Section A' }] } })).status, 200);
  const bad = await call(`/papers/${pid}/submit`, { method: 'POST' });
  assert.equal(bad.status, 422, 'total 4 != max 10');
  assert.ok(bad.json.issues.some((x) => x.includes('Total marks')));

  await call(`/papers/${pid}`, { method: 'PATCH', body: { questions: [{ question_id: q1.id, section_label: 'Section A' }, { question_id: q2.id, section_label: 'Section B' }] } });
  assert.equal((await call(`/papers/${pid}/submit`, { method: 'POST' })).status, 200);
  assert.equal(s.papers[0].status, 'submitted');
  assert.equal((await call(`/papers/${pid}`, { method: 'PATCH', body: { title: 'Edit after submit' } })).status, 409);
  assert.equal((await call(`/questions/${q1.id}`, { method: 'PATCH', body: { marks: 5 } })).status, 409, 'question frozen inside a submitted paper');
  assert.equal((await call(`/papers/${pid}`, { sub: '6' })).status, 404, 'draft/submitted paper is private');

  assert.equal((await call(`/review/papers/${pid}`, { role: 'admin', method: 'POST', body: { action: 'request_changes', comment: 'no' } })).status, 400, 'reason required');
  assert.equal((await call(`/review/papers/${pid}`, { role: 'admin', method: 'POST', body: { action: 'request_changes', comment: 'Add one more unit 3 question.' } })).status, 200);
  assert.equal(s.papers[0].status, 'changes_requested');
  assert.equal((await call(`/papers/${pid}/submit`, { method: 'POST' })).status, 200, 'resubmit after changes');
  assert.equal(s.papers[0].version, 2);
  assert.equal((await call(`/review/papers/${pid}`, { role: 'admin', method: 'POST', body: { action: 'approve' } })).status, 200);
  assert.equal(s.papers[0].status, 'approved');
  assert.ok(s.questions.every((q) => q.status === 'locked'), 'approval locks the questions');
  assert.equal((await call(`/review/papers/${pid}`, { role: 'admin', method: 'POST', body: { action: 'request_changes', comment: 'Too late now.' } })).status, 409);
  assert.equal((await call(`/questions/${q1.id}`, { method: 'PATCH', body: { marks: 5 } })).status, 409, 'locked question');
  const actions = s.events.map((e) => e.action);
  for (const a of ['created', 'submitted', 'changes_requested', 'approved']) assert.ok(actions.includes(a), `history has ${a}`);
});

test('a paper cannot be submitted when the exam is no longer scheduled', async (t) => {
  const { call, s } = await boot(t);
  const q = (await call('/questions', { method: 'POST', body: { ...LONG, marks: 10 } })).json.data;
  const pid = (await call('/papers', { method: 'POST', body: { schedule_id: 70, title: 'DBMS Paper' } })).json.data.id;
  await call(`/papers/${pid}`, { method: 'PATCH', body: { questions: [{ question_id: q.id }] } });
  s.examStatus = 'cancelled';
  const r = await call(`/papers/${pid}/submit`, { method: 'POST' });
  assert.equal(r.status, 422);
  assert.ok(r.json.issues.some((x) => x.includes('no longer open')));
});

test('missing question-bank tables report setup pending, not an empty bank', async (t) => {
  const { call } = await boot(t);
  const orig = db.execute;
  t.mock.method(db, 'execute', async (sql, a) => {
    if (sql.includes('exam_questions') || sql.includes('exam_question_papers')) throw Object.assign(new Error('no table'), { code: 'ER_NO_SUCH_TABLE' });
    return orig.call(db, sql, a);
  });
  const r = await call('/questions');
  assert.equal(r.status, 503);
  assert.equal(r.json.setup_pending, true);
});

test('there is no faculty route to create, edit or publish official exams or marks', async (t) => {
  const { call } = await boot(t);
  for (const [method, p] of [['POST', '/schedule'], ['PATCH', '/schedule/1'], ['DELETE', '/schedule/1'], ['POST', '/marks'], ['POST', '/duties']]) {
    assert.equal((await call(p, { method, body: {} })).status, 404, `${method} ${p}`);
  }
});

test('model rules: MCQ answer index normalised, non-MCQ options dropped', () => {
  const { checkTypeRules } = M._internal;
  assert.equal(checkTypeRules({ question_type: 'mcq', options: [' a ', 'b'], answer_key: 1 }).answer_key, '1');
  assert.equal(checkTypeRules({ question_type: 'short_answer', options: ['x'], status: 'draft' }).options, null);
});
