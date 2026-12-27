'use strict';
/** Faculty Study Materials API: auth, ownership, visibility and workflow. The database is mocked. Run: node --test src/routes/facultyStudyMaterials.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const ActivityLog = require('../models/activityLog.model');

const secret = 'faculty-sm-test-secret-local-only-0123456789';
const FAC = { 5: 9, 6: 10 };
const ALLOC = { allocation_id: 11, subject_id: 3, subject_code: 'CS301', subject_name: 'DS', course_id: 4, course_name: 'BTech', semester_number: 5, semester_name: 'Sem V',
  section_id: 6, section_name: 'A', batch_name: null, academic_year_id: 8, academic_year_name: '2026-2027', is_current: 1 };

function fake() {
  const s = { rows: [], files: [], next: 1, writes: [] };
  const exec = async (sql, a = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(a[1]), full_name: 'U', role: a[2] }]];
    if (sql.includes('FROM faculty f JOIN users u')) return [FAC[a[0]] ? [{ id: FAC[a[0]] }] : []];
    if (sql.includes('SELECT a.id AS allocation_id, cs.subject_id') && sql.includes('FOR UPDATE')) return [Number(a[0]) === 11 && Number(a[1]) === 5 ? [ALLOC] : []];
    if (sql.startsWith('SELECT * FROM study_materials WHERE id = ? AND uploaded_by = ? FOR UPDATE')) return [s.rows.filter(r => r.id === Number(a[0]) && r.uploaded_by === Number(a[1]))];
    if (sql.startsWith('SELECT material_id FROM study_material_files')) return [s.files.some(f => f.material_id === Number(a[0])) || s.rows.some(r => r.id === Number(a[0]) && r.original_filename) ? [{ material_id: Number(a[0]) }] : []];
    if (sql.includes('FROM subject_allocations a') && sql.includes('WHERE a.id = ? AND a.faculty_id = ?')) return [Number(a[0]) === 11 && a[1] === 9 ? [ALLOC] : []];
    if (sql.includes('FROM subject_allocations a') && sql.includes('WHERE a.faculty_id = ?')) return [a[0] === 9 ? [ALLOC] : []];
    if (sql.startsWith('SELECT id FROM syllabus_units')) return [Number(a[0]) === 50 && Number(a[1]) === 11 ? [{ id: 50 }] : []];
    if (sql.startsWith('INSERT INTO study_materials')) {
      s.rows.push({ id: s.next, title: a[0], material_type: a[2], allocation_id: a[3], unit_id: a[4], subject_id: a[5], course_id: a[6], semester_number: a[7], academic_year_id: a[8], status: 'pending', uploaded_by: a[9] });
      return [{ insertId: s.next++ }];
    }
    if (sql.includes('FROM study_materials m LEFT JOIN study_material_files f') && sql.includes('WHERE m.id = ? AND m.uploaded_by = ?')) {
      return [s.rows.filter((r) => r.id === Number(a[0]) && r.uploaded_by === Number(a[1])).map((r) => ({ ...r, views: 0, downloads: 0 }))];
    }
    if (sql.startsWith('SELECT * FROM study_materials WHERE id = ? AND uploaded_by = ?')) return [s.rows.filter((r) => r.id === Number(a[0]) && r.uploaded_by === Number(a[1]))];
    if (/^\s*(UPDATE|DELETE|INSERT)/i.test(sql)) {
      s.writes.push(sql);
      if (sql.startsWith('UPDATE study_materials m SET')) {
        const r = s.rows.find((x) => x.id === Number(a[0]) && x.uploaded_by === Number(a[1]));
        if (r) r.status = 'published';
        return [{ affectedRows: r ? 1 : 0 }];
      }
      if (sql.startsWith('UPDATE study_materials SET')) {
        const r = s.rows.find((x) => x.id === Number(a[a.length - 2]));
        if (r && sql.includes("status = 'pending'")) r.status = 'pending';
        if (r && sql.includes("status = 'archived'")) r.status = 'archived';
        if (r && sql.includes("status='published'")) r.status = 'published';
      }
      if (sql.startsWith('DELETE FROM study_materials')) s.rows = s.rows.filter((r) => r.id !== Number(a[0]));
      return [{ affectedRows: 1 }];
    }
    if (sql.includes('SELECT COUNT(*) AS total')) return [[{ total: s.rows.length }]];
    if (sql.includes('AS shared_this_week')) return [[{ published: 0, pending: s.rows.length, rejected: 0, shared_this_week: 0 }]];
    return [[]];
  };
  return { s, exec };
}

async function boot(t) {
  const original = process.env.JWT_SECRET; process.env.JWT_SECRET = secret;
  t.after(() => { if (original === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = original; });
  const { s, exec } = fake();
  t.mock.method(db, 'execute', exec);
  t.mock.method(db, 'getConnection', async () => ({ execute: exec, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} }));
  t.mock.method(ActivityLog, 'recordInTransaction', async () => {});
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => new Promise((r) => server.close(r)));
  const call = async (p, { role = 'faculty', sub = '5', method = 'GET', body, anon = false } = {}) => {
    const headers = { 'content-type': 'application/json', origin: 'http://localhost:4200' };
    if (!anon) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: sub, expiresIn: '1h' });
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/faculty-study-materials${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
  return { s, call };
}

const NEW = { allocation_id: 11, title: 'Linked Lists notes', material_type: 'notes', visibility: 'class', unit_id: 50 };

test('only signed-in faculty can use the workspace', async (t) => {
  const { call } = await boot(t);
  for (const p of ['/allocations', '/?allocation_id=11', '/1', '/1/download']) {
    assert.equal((await call(p, { anon: true })).status, 401, p);
    for (const role of ['student', 'admin']) assert.equal((await call(p, { role })).status, 403, `${p} as ${role}`);
  }
});

test('materials can be added only to your own class and official units; they start pending', async (t) => {
  const { call, s } = await boot(t);
  assert.equal((await call('/', { method: 'POST', body: { ...NEW, allocation_id: 12 } })).status, 404, 'not my class');
  assert.equal((await call('/', { method: 'POST', body: { ...NEW, unit_id: 99 } })).status, 400, 'unit of another class');
  assert.equal((await call('/', { method: 'POST', body: { ...NEW, material_type: 'video' } })).status, 400);
  const ok = await call('/', { method: 'POST', body: NEW });
  assert.equal(ok.status, 201);
  assert.equal(s.rows[0].status, 'pending', 'unpublished until the faculty member publishes');
  assert.equal(s.rows[0].allocation_id, 11, 'class-only keeps the allocation');
  const wide = await call('/', { method: 'POST', body: { ...NEW, title: 'Course outline', visibility: 'subject' } });
  assert.equal(wide.status, 400, 'subject-wide sharing is not allowed');
});

test('another faculty member cannot see, change or download my material', async (t) => {
  const { call } = await boot(t);
  const m = (await call('/', { method: 'POST', body: NEW })).json.data;
  for (const [method, p] of [['GET', `/${m.id}`], ['PATCH', `/${m.id}`], ['DELETE', `/${m.id}`], ['GET', `/${m.id}/download`], ['POST', `/${m.id}/archive`]]) {
    assert.equal((await call(p, { sub: '6', method, body: method === 'PATCH' ? { title: 'Hijack' } : undefined })).status, 404, `${method} ${p}`);
  }
  assert.equal((await call('/?allocation_id=11', { sub: '6' })).status, 404, 'cannot list another faculty class');
});

test('published materials are frozen; only pending/rejected can be edited or deleted', async (t) => {
  const { call, s } = await boot(t);
  const m = (await call('/', { method: 'POST', body: NEW })).json.data;
  s.rows[0].status = 'published';
  assert.equal((await call(`/${m.id}`, { method: 'PATCH', body: { title: 'New title here' } })).status, 409);
  assert.equal((await call(`/${m.id}`, { method: 'DELETE' })).status, 409);
  assert.equal((await call(`/${m.id}/archive`, { method: 'POST' })).status, 200);
  assert.equal(s.rows[0].status, 'archived');
});

test('editing a rejected material resubmits it for approval', async (t) => {
  const { call, s } = await boot(t);
  const m = (await call('/', { method: 'POST', body: NEW })).json.data;
  s.rows[0].status = 'rejected';
  assert.equal((await call(`/${m.id}`, { method: 'PATCH', body: { title: 'Linked Lists notes v2' } })).status, 200);
  assert.equal(s.rows[0].status, 'pending');
});

test('faculty can publish an owned class material with a file', async (t) => {
  const { call, s } = await boot(t);
  const m = (await call('/', { method: 'POST', body: NEW })).json.data;
  assert.equal((await call(`/${m.id}/publish`, { method: 'POST' })).status, 409);
  s.rows[0].original_filename = 'notes.pdf';
  assert.equal((await call(`/${m.id}/publish`, { sub: '6', method: 'POST' })).status, 404);
  assert.equal((await call(`/${m.id}/publish`, { method: 'POST' })).status, 200);
  assert.equal(s.rows[0].status, 'published');
});
