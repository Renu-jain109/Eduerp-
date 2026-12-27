const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validationResult } = require('express-validator');
const { listActivityLogValidator } = require('./activityLog.validator');

async function check(query) {
  const req = { query: { ...query } };
  for (const rule of listActivityLogValidator) await rule.run(req);
  return validationResult(req).array().map(e => `${e.path}: ${e.msg}`);
}

test('every role offered by the Audit Logs filter list is accepted, including parent', async () => {
  for (const role of ['admin', 'faculty', 'student', 'parent', 'unknown']) {
    assert.deepEqual(await check({ role }), [], `role ${role} should be valid`);
  }
});

test('module academic-requests combined with role parent is a valid request', async () => {
  assert.deepEqual(await check({ module: 'academic-requests', role: 'parent' }), []);
  assert.deepEqual(await check({ module: 'academic-requests' }), []);
});

test('role values that are not a plain role name are still rejected', async () => {
  for (const role of ["parent'; DROP TABLE users;--", 'Parent Role', '', 'x'.repeat(31), '9admin']) {
    assert.notDeepEqual(await check({ role }), [], `role ${JSON.stringify(role)} should be rejected`);
  }
});
