'use strict';
// Static check (reads source only, never loads the app or touches the database).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('every router is mounted once in app.js', () => {
  const src = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const mounts = [...src.matchAll(/app\.use\('(\/api\/[^']+)',\s*require\('\.\/routes\/([^']+)'\)\)/g)];
  assert.ok(mounts.length > 50, 'expected app.js to mount the API routers');
  const seen = new Map();
  for (const [, mount, file] of mounts) {
    assert.ok(!seen.has(file), `${file} is mounted twice (${seen.get(file)} and ${mount})`);
    seen.set(file, mount);
  }
});

test('studentPortal.routes.js declares each GET path once', () => {
  const src = fs.readFileSync(path.join(__dirname, 'routes', 'studentPortal.routes.js'), 'utf8');
  const paths = [...src.matchAll(/router\.get\('([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(paths.filter((p, i) => paths.indexOf(p) !== i), []);
});
