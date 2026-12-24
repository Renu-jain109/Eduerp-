'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calculateGrades } = require('./grade-calculation');

test('calculates credit-weighted GPA with the application passing and rounding rules', () => {
  assert.deepEqual(calculateGrades([
    { credits: '3', grade_points: '8', result_status: 'pass' },
    { credits: 2, grade_points: 9, result_status: 'pass' },
    { credits: 4, grade_points: 0, result_status: 'fail' },
    { credits: 1, grade_points: null, result_status: 'incomplete' },
  ]), { gpa: 8.4, registered: 10, earned: 5 });
  assert.equal(calculateGrades([
    { credits: 1, grade_points: 8, result_status: 'pass' },
    { credits: 2, grade_points: 9, result_status: 'pass' },
  ]).gpa, 8.67);
  assert.deepEqual(calculateGrades([{ credits: 3, result_status: 'fail' }]),
    { gpa: null, registered: 3, earned: 0 });
  assert.equal(calculateGrades(Array.from({ length: 4 }, () =>
    ({ credits: 3, grade_points: 8, result_status: 'pass' }))).gpa, 8);
});
