'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const { generate } = require('./feeDueGeneration.service');
const actor = { id: 7, role: 'admin', name: 'Admin' };
const input = { student_id: 1, structure_id: 2, due_date: '2027-01-10' };
function mock(overrides = {}) {
  const calls = []; let committed = false, rolled = false;
  const c = { beginTransaction: async () => {}, commit: async () => { committed = true; }, rollback: async () => { rolled = true; }, release: () => {}, execute: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.startsWith('SELECT s.id')) return [[{ id: 1, course_id: 3, academic_year_id: 4 }]];
    if (sql.startsWith('SELECT id,name')) return [[{ id: 2, name: 'Tuition', course_id: overrides.course ?? 3, academic_year_id: 4, amount: '100.00' }]];
    if (sql.startsWith('SELECT id FROM fee_dues')) return [overrides.duplicate ? [{ id: 9 }] : []];
    if (sql.startsWith('SELECT new_amount')) return [[{ new_amount: '120.00' }]];
    if (sql.startsWith('INSERT INTO fee_dues')) return [{ insertId: 5 }];
    if (overrides.failAudit) throw new Error('audit failed');
    return [{}];
  } };
  const original = db.getConnection; db.getConnection = async () => c;
  return { calls, committed: () => committed, rolled: () => rolled, restore: () => { db.getConnection = original; } };
}
test('admin generation snapshots the effective revision and audits atomically', async () => { const m = mock(); try { assert.equal(await generate(input, actor), 5); assert.equal(m.calls.find(x => x.sql.startsWith('INSERT INTO fee_dues')).params[4], '120.00'); assert.ok(m.calls.find(x => x.sql.includes('fee_structure_revisions')).sql.includes('effective_from<=CURDATE()')); assert.equal(m.committed(), true); } finally { m.restore(); } });
test('duplicate or mismatched structure rolls back', async () => { for (const options of [{ duplicate: true }, { course: 8 }]) { const m = mock(options); try { await assert.rejects(generate(input, actor)); assert.equal(m.rolled(), true); assert.equal(m.committed(), false); } finally { m.restore(); } } });
test('audit failure rolls back and non-admin is denied', async () => { const m = mock({ failAudit: true }); try { await assert.rejects(generate(input, actor), /audit failed/); assert.ok(m.rolled()); await assert.rejects(generate(input, { id: 2, role: 'faculty' }), e => e.status === 403); } finally { m.restore(); } });
