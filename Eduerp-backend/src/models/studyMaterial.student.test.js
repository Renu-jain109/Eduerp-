const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const model = require('./studyMaterial.model');

test('student material list carries the stable subject id and code, still scoped to the signed-in student', async t => {
  let seen;
  t.mock.method(db, 'execute', async (sql, params) => { seen = { sql, params }; return [[]]; });
  await model.studentList(77);
  assert.match(seen.sql, /m\.subject_id,s\.code subject_code,s\.name subject_name/);
  assert.match(seen.sql, /m\.status='published'/);
  assert.match(seen.sql, /u\.identity_id=st\.identity_id/);
  assert.deepEqual(seen.params, [77]);
});

test('student preview and download use the same visibility rule and log their own action', async t => {
  const calls = [];
  t.mock.method(db, 'execute', async (sql, params) => {
    calls.push({ sql, params });
    return sql.startsWith('INSERT') ? [{}] : [[{ original_filename: 'n.pdf', mime_type: 'application/pdf', contents: Buffer.from('x') }]];
  });
  await model.studentFile(5, 77, 'view');
  await model.studentFile(5, 77);
  assert.match(calls[0].sql, /m\.status='published'/);
  assert.deepEqual(calls[0].params, [5, 77]);
  assert.equal(calls[1].params[2], 'view');
  assert.equal(calls[3].params[2], 'download');
  await assert.rejects(model.studentFile(5, 77, 'delete'), { status: 400 });
});

test('a material outside the student scope is not found for preview', async t => {
  t.mock.method(db, 'execute', async () => [[]]);
  await assert.rejects(model.studentFile(5, 77, 'view'), { status: 404 });
});
