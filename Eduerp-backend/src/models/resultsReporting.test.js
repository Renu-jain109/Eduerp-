'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const reporting = require('./resultsReporting.model');

test('report filters are parameterized and preserve publication status', () => {
  const filters = reporting.buildFilters({ academicYearId: 36, courseId: 4, status: 'draft', examinationId: 9 });
  assert.deepEqual(filters.values, [36, 4, 'draft', 9]);
  assert.match(filters.where, /sr\.status = \?/);
  assert.match(filters.where, /EXISTS/);
  assert.doesNotMatch(filters.where, /36|draft|9/);
});

test('report calculates across full filter set and paginates rows', async () => {
  const original = db.execute;
  const calls = [];
  db.execute = async (sql, params) => { calls.push({ sql, params }); return calls.length === 1 ? [[{ total: 21, backlogs: 2 }]] : [[{ id: 5 }]]; };
  try {
    const result = await reporting.getAdminReport({ academicYearId: 36, page: 2 });
    assert.equal(result.summary.total, 21);
    assert.equal(result.rows[0].id, 5);
    assert.deepEqual(calls[1].params, [36, '20', '20']);
    assert.match(calls[0].sql, /fail_count/);
  } finally { db.execute = original; }
});

test('snapshot uses one filtered query and rejects oversized exports', async () => {
  const original = db.execute; let calls = 0;
  db.execute = async (sql, params) => { calls++; assert.match(sql, /sr\.status = \?/); assert.deepEqual(params, [36, 'published', '5001']); return [[{ id: 1 }]]; };
  try { const rows = await reporting.getAdminSnapshot({ academicYearId: 36, status: 'published' }); assert.equal(rows.length, 1); assert.equal(calls, 1); } finally { db.execute = original; }
  db.execute = async () => [Array.from({length: 5001}, (_, id) => ({id}))];
  try { await assert.rejects(reporting.getAdminSnapshot({}), e => e.status === 413); } finally { db.execute = original; }
});
