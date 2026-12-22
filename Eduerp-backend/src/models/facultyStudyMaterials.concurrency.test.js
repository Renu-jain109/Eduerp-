'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const sm = require('./studyMaterial.model');
const activity = require('./activityLog.model');
const faculty = require('./facultyStudyMaterials.model');

for (const scenario of ['owned', 'allocation removed', 'published']) {
  test(`faculty file upload ${scenario}`, async t => {
    const events = [];
    t.mock.method(sm, 'inspectFile', () => {});
    t.mock.method(sm, 'saveFile', async (_id, _name, _mime, _body, conn) => { assert.ok(conn); events.push('file'); });
    t.mock.method(activity, 'recordInTransaction', async () => { events.push('audit'); });
    t.mock.method(db, 'execute', async sql => {
      if (sql.includes('FROM study_materials m')) return [[{ id: 1, uploaded_by: 5, allocation_id: 11, status: 'pending' }]];
      throw new Error(`Unexpected pool query: ${sql}`);
    });
    t.mock.method(db, 'getConnection', async () => ({
      beginTransaction: async () => events.push('begin'), commit: async () => events.push('commit'),
      rollback: async () => events.push('rollback'), release: () => events.push('release'),
      execute: async (sql, args) => {
        assert.match(sql, /a\.status='active'[\s\S]*FOR UPDATE/);
        assert.deepEqual(args, [1, 5, 5]);
        return [scenario === 'allocation removed' ? [] : [{ id: 1, title: 'Material', status: scenario === 'published' ? 'published' : 'pending' }]];
      },
    }));
    const op = faculty.upload({ id: 5, role: 'faculty' }, 1, 'file.pdf', 'application/pdf', Buffer.from('file'));
    if (scenario === 'owned') { await op; assert.deepEqual(events, ['begin', 'file', 'audit', 'commit', 'release']); }
    else { await assert.rejects(op, { status: scenario === 'published' ? 409 : 404 }); assert.deepEqual(events, ['begin', 'rollback', 'release']); }
  });
}

for (const operation of ['update', 'publish', 'archive', 'remove']) {
  test(`faculty material ${operation} rejects a stale status before writing`, async t => {
    const writes = [], events = [];
    t.mock.method(db, 'getConnection', async () => ({
      beginTransaction: async () => events.push('begin'), commit: async () => events.push('commit'), rollback: async () => events.push('rollback'), release: () => events.push('release'),
      execute: async sql => {
        if (sql.includes('FROM study_materials WHERE id = ?')) return [[{ id: 1, uploaded_by: 5, allocation_id: 11, status: operation === 'archive' ? 'pending' : 'published', title: 'Material', subject_id: 3, course_id: 4, semester_number: 5, academic_year_id: 8 }]];
        if (sql.includes('FROM subject_allocations a')) return [[{ allocation_id: 11, subject_id: 3, course_id: 4, semester_number: 5, academic_year_id: 8 }]];
        if (/^\s*(UPDATE|INSERT|DELETE)/.test(sql)) { writes.push(sql); return [{ affectedRows: 1 }]; }
        throw new Error(`Unexpected query: ${sql}`);
      },
    }));
    const actor = { id: 5, role: 'faculty' };
    const actions = { update: () => faculty.update(actor, 1, { title: 'Changed' }), publish: () => faculty.publish(actor, 1), archive: () => faculty.archive(actor, 1), remove: () => faculty.remove(actor, 1) };
    await assert.rejects(actions[operation](), { status: 409 });
    assert.equal(writes.length, 0);
    assert.deepEqual(events, ['begin', 'rollback', 'release']);
  });
}

for (const operation of ['create', 'update', 'publish', 'archive', 'remove']) {
  for (const allowed of [true, false]) {
    test(`faculty material ${operation} ${allowed ? 'commits with ownership' : 'denies a removed allocation'}`, async t => {
      const events = [], writes = [];
      t.mock.method(activity, 'recordInTransaction', async () => { events.push('audit'); });
      t.mock.method(db, 'execute', async sql => {
        if (sql.includes('FROM study_materials m')) return [[{ id: 1, uploaded_by: 5, allocation_id: 11, status: 'pending' }]];
        throw new Error(`Unexpected pool query: ${sql}`);
      });
      t.mock.method(db, 'getConnection', async () => ({
        beginTransaction: async () => events.push('begin'), commit: async () => events.push('commit'),
        rollback: async () => events.push('rollback'), release: () => events.push('release'),
        execute: async (sql) => {
          if (sql.includes('FROM study_materials WHERE id = ?') && sql.includes('FOR UPDATE')) return [[{ id: 1, uploaded_by: 5, allocation_id: 11, status: operation === 'archive' ? 'published' : 'pending', title: 'Material', subject_id: 3, course_id: 4, semester_number: 5, academic_year_id: 8 }]];
          if (sql.includes('FROM subject_allocations a') && sql.includes('FOR UPDATE')) return [allowed ? [{ allocation_id: 11, subject_id: 3, course_id: 4, semester_number: 5, academic_year_id: 8 }] : []];
          if (sql.includes('FROM study_material_files') && sql.includes('FOR UPDATE')) return [[{ material_id: 1 }]];
          if (/^\s*(INSERT|UPDATE|DELETE)/.test(sql)) { writes.push(sql); return [{ affectedRows: 1, insertId: 1 }]; }
          throw new Error(`Unexpected transaction query: ${sql}`);
        },
      }));
      const actor = { id: 5, role: 'faculty' };
      const operations = {
        create: () => faculty.create(actor, { allocation_id: 11, title: 'Material', material_type: 'notes', visibility: 'class' }),
        update: () => faculty.update(actor, 1, { title: 'Updated' }), publish: () => faculty.publish(actor, 1),
        archive: () => faculty.archive(actor, 1), remove: () => faculty.remove(actor, 1),
      };
      if (allowed) { await operations[operation](); assert.ok(writes.length); assert.ok(events.includes('commit')); }
      else { await assert.rejects(operations[operation](), { status: 404 }); assert.equal(writes.length, 0); assert.ok(events.includes('rollback')); }
    });
  }
}
