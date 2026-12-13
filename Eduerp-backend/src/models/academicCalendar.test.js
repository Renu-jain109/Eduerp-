const assert = require('node:assert/strict');
const { test } = require('node:test');
const db = require('../config/db');
const AcademicCalendar = require('./academicCalendar.model');

test('academicCalendar.model exports all required lifecycle and query methods', () => {
  for (const fn of ['list', 'getById', 'create', 'update', 'publish', 'cancel', 'archive', 'restore', 'remove', 'visibleForStudent', 'upcoming', 'milestones']) {
    assert.equal(typeof AcademicCalendar[fn], 'function', `Expected ${fn} to be a function`);
  }
});

test('create rejects end_date before start_date', async () => {
  await assert.rejects(
    () => AcademicCalendar.create({ academic_year_id: 1, title: 'Test', start_date: '2026-10-10', end_date: '2026-10-05' }, { id: 1, name: 'Admin', role: 'admin' }),
    { status: 400, message: 'End date cannot precede start date.' }
  );
});

test('create rejects end_time <= start_time for same-day non-all-day event', async () => {
  await assert.rejects(
    () => AcademicCalendar.create({ academic_year_id: 1, title: 'Test', start_date: '2026-10-10', end_date: '2026-10-10', is_all_day: false, start_time: '14:00', end_time: '12:00' }, { id: 1, name: 'Admin', role: 'admin' }),
    { status: 400, message: 'End time must be after start time.' }
  );
});

test('getById enforces RBAC for non-admin users on draft or out-of-scope events', async t => {
  const orig = db.execute;
  t.after(() => { db.execute = orig; });
  db.execute = async () => [[{ id: 1, status: 'draft', audience: 'all' }]];
  await assert.rejects(() => AcademicCalendar.getById(1, { id: 2, role: 'student' }), { status: 403 });

  db.execute = async () => [[{ id: 2, status: 'published', audience: 'faculty' }]];
  await assert.rejects(() => AcademicCalendar.getById(2, { id: 2, role: 'student' }), { status: 403 });
});
