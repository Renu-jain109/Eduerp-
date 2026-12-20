'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const scales = require('./gradingScaleManagement.model');
const valid = () => ({ name: 'Scale', bands: [{ grade_letter: 'F', min_percentage: 0, max_percentage: 40, grade_points: 0, is_pass: false }, { grade_letter: 'P', min_percentage: 40, max_percentage: 100, grade_points: 5, is_pass: true }] });

test('accepts full contiguous half-open bands and decimal points', () => { const data = valid(); data.bands[1].grade_points = 1.15; assert.equal(scales.validateScale(data).bands[1].grade_points, 1.15); });
test('rejects gaps, overlaps and incomplete coverage', () => {
  for (const min of [39, 41]) { const data = valid(); data.bands[1].min_percentage = min; assert.throws(() => scales.validateScale(data), /contiguous/); }
  const data = valid(); data.bands[1].max_percentage = 99; assert.throws(() => scales.validateScale(data), /full range/);
});
test('rejects duplicate labels and reversed pass or grade point ordering', () => {
  let data = valid(); data.bands[1].grade_letter = 'f'; assert.throws(() => scales.validateScale(data), /unique/);
  data = valid(); data.bands[0].grade_points = 6; assert.throws(() => scales.validateScale(data), /Higher bands/);
  data = valid(); data.bands[0].is_pass = true; data.bands[1].is_pass = false; assert.throws(() => scales.validateScale(data), /Higher bands/);
});
test('rejects modifying a used scale and rolls back without writes', async () => {
  const original = db.getConnection, sql = []; let rolledBack = false, released = false;
  db.getConnection = async () => ({ beginTransaction: async () => {}, rollback: async () => { rolledBack = true; }, release: () => { released = true; }, execute: async query => { sql.push(query); return query.includes('FROM grading_scales') ? [[{ id: 1, is_active: 0, is_default: 0 }]] : [[{ count: 1 }]]; } });
  try { await assert.rejects(scales.updateScale(1, valid()), e => e.status === 409); assert.equal(rolledBack, true); assert.equal(released, true); assert.equal(sql.length, 2); } finally { db.getConnection = original; }
});
test('rejects editing active scale before modifying rows', async () => {
  const original = db.getConnection, sql = [];
  db.getConnection = async () => ({ beginTransaction: async () => {}, rollback: async () => {}, release: () => {}, execute: async query => { sql.push(query); return [[{ id: 1, is_active: 1, is_default: 1 }]]; } });
  try { await assert.rejects(scales.updateScale(1, valid()), e => e.status === 409); assert.equal(sql.length, 1); } finally { db.getConnection = original; }
});
