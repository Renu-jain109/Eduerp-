'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const faculty = require('./facultyMentoring.model');
const mentoring = require('./studentMentoring.model');

const operations = [
  ['case transition', () => faculty.transition(5, 10, 'resolve', {}, { id: 5 })],
  ['session creation', () => faculty.createSession(5, { case_id: 10, session_date: '2000-01-01' }, { id: 5 })],
  ['session update', () => faculty.updateSession(5, 20, { status: 'cancelled' }, { id: 5 })],
  ['plan creation', () => faculty.createPlan(5, { case_id: 10, title: 'Plan' }, { id: 5 })],
  ['plan update', () => faculty.updatePlan(5, 30, { status: 'done' }, { id: 5 })],
];

function setup(t, { changed = false, affectedRows = 1, allocationChanged = false, noOpenCase = false, failSession = false } = {}) {
  const statements = [], events = [];
  t.mock.method(db, 'execute', async (sql) => {
    if (sql.includes('JOIN users u ON u.identity_id = f.identity_id')) return [[{ id: 7, name: 'Faculty' }]];
    if (sql.includes('SELECT ma.id FROM mentor_allocations')) return [[{ id: 1 }]];
    if (sql.includes('SELECT id, student_id, status FROM mentoring_cases')) return [[{ id: 10, student_id: 11, status: 'active' }]];
    if (sql.includes('SELECT ms.id FROM mentoring_sessions')) return [[{ id: 20 }]];
    if (sql.includes('SELECT p.id FROM mentoring_action_plans')) return [[{ id: 30 }]];
    if (sql.includes('SELECT id, mentor_id FROM mentoring_cases')) return [noOpenCase ? [] : [{ id: 10, mentor_id: 7 }]];
    throw new Error(`Unexpected pool query: ${sql}`);
  });
  t.mock.method(db, 'getConnection', async () => ({
    beginTransaction: async () => events.push('begin'),
    commit: async () => events.push('commit'),
    rollback: async () => events.push('rollback'),
    release: () => events.push('release'),
    execute: async (sql, args = []) => {
      statements.push({ sql, args });
      if (sql.includes('FROM mentor_allocations ma JOIN students')) return [allocationChanged ? [] : [{ id: 1 }]];
      if (sql.includes('FROM mentoring_cases WHERE id = ?') || sql.includes('JOIN mentoring_cases mc ON mc.id =')) {
        assert.match(sql, /mentor_id = \?[^]*FOR UPDATE/);
        assert.equal(args[1], 7);
        return [changed ? [] : [{ id: 10, case_id: 10, student_id: 11, title: 'Case', case_title: 'Case', status: 'active', d: '2000-01-01' }]];
      }
      if (sql.includes('FROM students s JOIN institutional_identities')) return [[{ id: 11, academic_year_id: 8 }]];
      if (sql.includes('FROM faculty f JOIN institutional_identities')) return [[{ id: 7 }]];
      if (sql.includes('FROM academic_years')) return [[{ id: 8 }]];
      if (sql.includes("FROM mentoring_cases WHERE student_id")) return [[]];
      if (sql.includes('INSERT INTO mentoring_sessions') && failSession) throw new Error('Session insert failed');
      if (/^\s*(INSERT|UPDATE)/.test(sql)) return [{ affectedRows, insertId: 50 }];
      throw new Error(`Unexpected transaction query: ${sql}`);
    },
  }));
  for (const name of ['getCase', 'getSession', 'getPlan']) t.mock.method(mentoring, name, async id => ({ id }));
  return { statements, events };
}

for (const [name, operation] of operations) {
  test(`${name} validates ownership under the mutation transaction lock`, async t => {
    const { statements, events } = setup(t);
    await operation();
    assert.ok(statements.some(s => /mentor_id = \?[^]*FOR UPDATE/.test(s.sql)));
    assert.ok(statements.some(s => /^\s*(UPDATE|INSERT)/.test(s.sql)));
    assert.deepEqual(events, ['begin', 'commit', 'release']);
  });

  test(`${name} rejects ownership changed after the initial check`, async t => {
    const { statements, events } = setup(t, { changed: true });
    await assert.rejects(operation(), { status: 404 });
    assert.ok(!statements.some(s => /^\s*(UPDATE|INSERT|DELETE)/.test(s.sql)));
    assert.deepEqual(events, ['begin', 'rollback', 'release']);
  });
}

test('case creation rechecks the allocation inside the transaction', async t => {
  const { statements, events } = setup(t, { allocationChanged: true });
  await assert.rejects(faculty.createCase(5, { student_id: 11, title: 'Case', category: 'academic' }, { id: 5 }), { status: 404 });
  assert.match(statements[0].sql, /FOR UPDATE/);
  assert.ok(!statements.some(s => /^\s*(UPDATE|INSERT|DELETE)/.test(s.sql)));
  assert.deepEqual(events, ['begin', 'rollback', 'release']);
});

test('case creation succeeds when its allocation is still owned', async t => {
  const { statements, events } = setup(t);
  assert.deepEqual(await faculty.createCase(5, { student_id: 11, title: 'Case', category: 'academic' }, { id: 5 }), { id: 50 });
  assert.match(statements[0].sql, /FOR UPDATE/);
  assert.deepEqual(events, ['begin', 'commit', 'release']);
});

test('student-selected session rechecks allocation even when the case is still owned', async t => {
  const { statements, events } = setup(t, { allocationChanged: true });
  await assert.rejects(faculty.createSession(5, { student_id: 11, session_date: '2000-01-01' }, { id: 5 }), { status: 404 });
  assert.match(statements[0].sql, /FOR UPDATE/);
  assert.ok(!statements.some(s => /^\s*(UPDATE|INSERT|DELETE)/.test(s.sql)));
  assert.deepEqual(events, ['begin', 'rollback', 'release']);
});

test('a missing mutation target rolls back without recording an event', async t => {
  const { statements, events } = setup(t, { affectedRows: 0 });
  await assert.rejects(faculty.transition(5, 10, 'resolve', {}, { id: 5 }), { status: 404 });
  assert.ok(!statements.some(s => s.sql.includes('INSERT INTO mentoring_events')));
  assert.deepEqual(events, ['begin', 'rollback', 'release']);
});

const newCaseSession = () => faculty.createSession(5, { student_id: 11, session_date: '2000-01-01', new_case: { title: 'New case', category: 'academic' } }, { id: 5 });

test('new case and session commit together in one transaction', async t => {
  const { statements, events } = setup(t, { noOpenCase: true });
  assert.deepEqual(await newCaseSession(), { id: 50 });
  assert.ok(statements.some(s => s.sql.includes('INSERT INTO mentoring_cases')));
  assert.ok(statements.some(s => s.sql.includes('INSERT INTO mentoring_sessions')));
  assert.deepEqual(events, ['begin', 'commit', 'release']);
});

test('session failure rolls back the newly created case and its event', async t => {
  const { statements, events } = setup(t, { noOpenCase: true, failSession: true });
  await assert.rejects(newCaseSession(), /Session insert failed/);
  assert.ok(statements.some(s => s.sql.includes('INSERT INTO mentoring_cases')));
  assert.ok(statements.some(s => s.sql.includes('INSERT INTO mentoring_sessions')));
  assert.deepEqual(events, ['begin', 'rollback', 'release']);
});

test('session failure on an existing case does not modify that case', async t => {
  const { statements, events } = setup(t, { failSession: true });
  await assert.rejects(faculty.createSession(5, { student_id: 11, session_date: '2000-01-01' }, { id: 5 }), /Session insert failed/);
  assert.ok(!statements.some(s => /(?:INSERT INTO|UPDATE|DELETE FROM) mentoring_cases/.test(s.sql)));
  assert.deepEqual(events, ['begin', 'rollback', 'release']);
});

test('allocation lost before new-case creation produces no case or session', async t => {
  const { statements, events } = setup(t, { noOpenCase: true, allocationChanged: true });
  await assert.rejects(newCaseSession(), { status: 404 });
  assert.ok(!statements.some(s => /^\s*(INSERT|UPDATE|DELETE)/.test(s.sql)));
  assert.deepEqual(events, ['begin', 'rollback', 'release']);
});
