'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const sessionPath = require.resolve('../middleware/session');
require.cache[sessionPath] = { id: sessionPath, filename: sessionPath, loaded: true, exports: {
  authenticate: (req, res, next) => { req.auth = { id: 1, role: 'admin' }; next(); },
  authorize: (...roles) => (req, res, next) => roles.includes(req.auth.role) ? next() : res.sendStatus(403),
} };

test('administrator management endpoints reject writes before their controllers', async t => {
  const app = express();
  app.use('/assignments', require('./assignment.routes'));
  app.use('/study-materials', require('./studyMaterial.routes'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const cases = [
    ['POST', '/assignments'], ['PATCH', '/assignments/1'], ['DELETE', '/assignments/1'],
    ['POST', '/assignments/1/publish'], ['POST', '/assignments/1/submissions'],
    ['PATCH', '/assignments/submissions/1/evaluate'], ['DELETE', '/assignments/submissions/1'],
    ['POST', '/study-materials'], ['PATCH', '/study-materials/1'], ['DELETE', '/study-materials/1'],
    ['PUT', '/study-materials/1/file'], ['POST', '/study-materials/1/approve'], ['POST', '/study-materials/bulk'],
  ];
  for (const [method, path] of cases) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method });
    assert.equal(response.status, 403, `${method} ${path}`);
  }
});
