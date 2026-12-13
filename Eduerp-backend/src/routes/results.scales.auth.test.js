'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const auditPath = require.resolve('../models/activityLog.model');
require.cache[auditPath] = { id: auditPath, filename: auditPath, loaded: true, exports: { recordAuthentication: async () => {} } };
const router = require('./results.routes');

for (const [method, path] of [['post', '/scales'], ['put', '/scales/:id'], ['post', '/scales/:id/default'], ['get', '/admin-report-snapshot']]) {
  test(`${method.toUpperCase()} ${path} is restricted to admin`, async () => {
    const route = router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route;
    const authorization = route.stack[0].handle;
    for (const role of ['faculty', 'student', 'parent']) {
      let status = 200, passed = false;
      const res = { status(value) { status = value; return this; }, json() { return this; } };
      await authorization({ auth: { id: 1, role } }, res, () => { passed = true; });
      assert.equal(status, 403); assert.equal(passed, false);
    }
    let passed = false;
    await authorization({ auth: { id: 1, role: 'admin' } }, {}, () => { passed = true; });
    assert.equal(passed, true);
  });
}
