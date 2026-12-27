'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const faculty = require('./facultyAssignments.model');
const base = require('./assignment.model');

for (const allocationRemoved of [false, true]) {
  test(`faculty assignment status change ${allocationRemoved ? 'rejects removed allocation' : 'accepts current allocation'}`, async t => {
    const writes = [];
    t.mock.method(db, 'execute', async (sql, params) => {
      if (sql.includes('JOIN faculty f ON f.identity_id = u.identity_id')) return [[{ id: 50 }]];
      if (sql.includes('SELECT id FROM assignments WHERE id = ? AND faculty_id = ?')) return [[{ id: 1 }]];
      if (sql.includes('FROM assignments a') && sql.includes('WHERE a.id = ?')) return [[{ id: 1, title: 'Assignment', code: 'ASS-1', status: 'draft', due_at: '2099-01-01 10:00', submissions: 0 }]];
      if (sql.startsWith('INSERT INTO assignment_events')) { writes.push({ sql, params }); return [{ affectedRows: 1 }]; }
      throw new Error(`Unexpected query: ${sql}`);
    });
    t.mock.method(db, 'getConnection', async () => ({
      beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
      execute: async (sql, params) => {
        writes.push({ sql, params });
        if (sql.includes('FROM assignments') && sql.includes('FOR UPDATE')) return [allocationRemoved ? [] : [{ id: 1, due_at: '2099-01-01 10:00' }]];
        if (sql.startsWith('UPDATE assignments SET status')) return [{ affectedRows: 1 }];
        if (sql.startsWith('INSERT INTO assignment_events')) return [{ affectedRows: 1 }];
        throw new Error(`Unexpected transaction query: ${sql}`);
      },
    }));
    const operation = faculty.setStatus(5, 1, 'publish', { id: 5, name: 'Faculty' });
    if (allocationRemoved) await assert.rejects(operation, { status: 409 });
    else assert.equal(await operation, 1);
    assert.match(writes[0].sql, /al\.status='active'[\s\S]*FOR UPDATE/);
    assert.equal(writes[0].params.at(-1), 5);
    assert.equal(writes.some(w => w.sql.startsWith('INSERT INTO assignment_events')), !allocationRemoved);
  });
}

for (const operation of ['create', 'update', 'remove', 'addSubmission', 'evaluate', 'reopenSubmission']) {
  for (const allowed of [true, false]) {
    test(`faculty assignment ${operation} ${allowed ? 'commits with allocation' : 'denies a removed allocation'}`, async t => {
      const events = [];
      const assignment = { id: 1, faculty_id: 50, subject_id: 3, course_id: 4, semester_number: 5, academic_year_id: 8 };
      t.mock.method(db, 'execute', async (sql) => {
        if (sql.includes('JOIN faculty f ON f.identity_id = u.identity_id')) return [[{ id: 50 }]];
        if (sql.includes('SELECT id FROM assignments WHERE id = ? AND faculty_id = ?')) return [[{ id: 1 }]];
        if (sql.includes('FROM subject_allocations a') && sql.includes('AS students')) return [[{ ...assignment, allocation_id: 1, section_id: 6, subject_code: 'S', subject_name: 'Subject', course_name: 'Course', semester_name: 'Term', section_name: 'A', academic_year_name: 'Year', students: 1 }]];
        if (sql.includes('SELECT st.id FROM students st JOIN assignments')) return [[{ id: 11 }]];
        throw new Error(`Unexpected pool query: ${sql}`);
      });
      t.mock.method(base, 'get', async () => assignment);
      t.mock.method(base, 'getSubmission', async () => ({ id: 2, assignment_id: 1, student_id: 11 }));
      t.mock.method(base, operation, async (...args) => { assert.ok(args.at(-1).execute); events.push('write'); return 1; });
      t.mock.method(db, 'getConnection', async () => ({
        beginTransaction: async () => events.push('begin'), commit: async () => events.push('commit'),
        rollback: async () => events.push('rollback'), release: () => events.push('release'),
        execute: async (sql) => {
          if (sql.includes('SELECT a.* FROM assignments') && sql.includes('FOR UPDATE')) return [[assignment]];
          if (sql.includes('FROM subject_allocations al') && sql.includes('FOR UPDATE')) return [allowed ? [{ id: 1, faculty_id: 50 }] : []];
          if (sql.includes('SELECT st.id FROM students') && sql.includes('FOR UPDATE')) return [[{ id: 11 }]];
          if (sql.includes('FROM assignment_submissions WHERE id=? FOR UPDATE')) return [[{ id: 2, assignment_id: 1, student_id: 11 }]];
          throw new Error(`Unexpected transaction query: ${sql}`);
        },
      }));
      const actor = { id: 5, name: 'Faculty' };
      const actions = {
        create: () => faculty.create(5, assignment, actor), update: () => faculty.update(5, 1, { title: 'Changed' }, actor),
        remove: () => faculty.remove(5, 1, actor), addSubmission: () => faculty.addSubmission(5, 1, { student_id: 11 }, actor),
        evaluate: () => faculty.evaluate(5, 2, { marks: 5 }, actor), reopenSubmission: () => faculty.reopenSubmission(5, 2, actor),
      };
      if (allowed) { await actions[operation](); assert.deepEqual(events, ['begin', 'write', 'commit', 'release']); }
      else { await assert.rejects(actions[operation](), { status: 404 }); assert.deepEqual(events, ['begin', 'rollback', 'release']); }
    });
  }
}
