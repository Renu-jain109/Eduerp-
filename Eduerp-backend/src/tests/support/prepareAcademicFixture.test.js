'use strict';
/** Guard tests for the fixture preparation script. No database connection. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkTarget, prepare } = require('./prepareAcademicFixture');

const good = { EDUERP_ISOLATED_MYSQL_PORT: '3399', EDUERP_ISOLATED_MYSQL_DIR: 'C:/tmp/eduerp-academic-mysql-x', EDUERP_STUDENT_OPERATIONS_FIXTURE: 'academic_fixture_' + 'a'.repeat(32) };

test('accepts only the throw-away academic server and an academic_fixture_<32 hex> database', () => {
  assert.equal(checkTarget(good).ok, true);
  assert.equal(checkTarget({ ...good, EDUERP_ISOLATED_MYSQL_PORT: '3306' }).ok, false);
  assert.equal(checkTarget({ ...good, EDUERP_ISOLATED_MYSQL_PORT: '' }).ok, false);
  assert.equal(checkTarget({ ...good, EDUERP_ISOLATED_MYSQL_DIR: 'C:/ProgramData/MySQL/Data' }).ok, false);
  assert.equal(checkTarget({ ...good, EDUERP_STUDENT_OPERATIONS_FIXTURE: 'eduerp_db' }).ok, false);
  assert.equal(checkTarget({ ...good, EDUERP_STUDENT_OPERATIONS_FIXTURE: 'academic_fixture_123' }).ok, false);
});

test('prepare refuses before connecting when the target is not the throw-away fixture', async () => {
  await assert.rejects(prepare({ ...good, EDUERP_STUDENT_OPERATIONS_FIXTURE: 'eduerp_db' }), /academic_fixture_/);
  await assert.rejects(prepare({ ...good, EDUERP_ISOLATED_MYSQL_PORT: '3306' }), /not 3306/);
});
