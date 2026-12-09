const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { writeFileSync, unlinkSync } = require('node:fs');
const { join } = require('node:path');

// Restore lifecycle checks run against a fake executor so no real database is touched.
function sandbox(model, expectation) {
  const script = `
    const root = ${JSON.stringify(join(__dirname, '..', '..'))};
    const dbPath = require.resolve(root + '/src/config/db');
    const txPath = require.resolve(root + '/src/models/academicTransaction');
    const auditPath = require.resolve(root + '/src/models/activityLog.model');
    const updates = [];
    const audits = [];
    const doc = ${JSON.stringify(model)};
    const model = doc;
    require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { execute: async () => [[], []] } };
    require.cache[auditPath] = { id: auditPath, filename: auditPath, loaded: true,
      exports: { recordInTransaction: async (conn, entry) => audits.push(entry) } };
    require.cache[txPath] = { id: txPath, filename: txPath, loaded: true,
      exports: { fail: (status, message) => Object.assign(new Error(message), { status }),
        transaction: async work => work({ execute: async (sql, params) => {
          if (/FROM shared_documents d WHERE d\\.id/.test(sql)) return [[doc]];
          if (/replaces_id=\\?/.test(sql)) return model.replacementStatus ? [[{ id: 2, status: model.replacementStatus }]] : [[], []];
          if (/activity_log/.test(sql)) return [[${JSON.stringify(model.trail ?? null)}]];
          if (/^UPDATE shared_documents/.test(sql)) updates.push({ sql, params });
          if (/INSERT INTO activity_log/.test(sql)) audits.push(params);
          return [{ affectedRows: 1 }, []];
        } }), ready: async () => true, supported: () => {} } };
    const Documents = require(root + '/src/models/sharedDocuments.model');
    (async () => {
      const assert = require('node:assert/strict');
      try { await (${expectation}); console.log('ok'); }
      catch (error) { console.error((error.status ?? '') + ' ' + error.message); process.exit(1); }
    })();
  `;
  const file = join(__dirname, 'restore-sandbox.tmp.cjs');
  writeFileSync(file, script);
  try { return execFileSync(process.execPath, [file], { stdio: 'pipe' }).toString(); }
  finally { unlinkSync(file); }
}

const actor = { id: 1, name: 'Admin', role: 'admin' };

test('restore returns 409 when the document is not archived', () => {
  const output = sandbox({ id: 1, status: 'verified', application_id: null, rejection_reason: null },
    `Documents.restore(${JSON.stringify(actor)}, 1).then(() => assert.fail('expected 409'), e => assert.equal(e.status, 409))`);
  assert.match(output, /ok/);
});

test('restore blocks superseded versions while an active replacement exists', () => {
  const output = sandbox({ id: 1, status: 'archived', application_id: null, rejection_reason: null, replacementStatus: 'verified' },
    `Documents.restore(${JSON.stringify(actor)}, 1).then(() => assert.fail('expected 409'), e => { assert.equal(e.status, 409); assert.match(e.message, /replacement/i); })`);
  assert.match(output, /ok/);
});

test('restore falls back to pending verification without a reliable trail', () => {
  const output = sandbox({ id: 1, status: 'archived', application_id: null, rejection_reason: null, replacementStatus: null, trail: null },
    `Documents.restore(${JSON.stringify(actor)}, 1).then(r => assert.equal(r.status, 'pending_verification'))`);
  assert.match(output, /ok/);
});

test('restore recovers the previously verified state from the audit trail', () => {
  const output = sandbox({
    id: 1, status: 'archived', application_id: null, rejection_reason: null, replacementStatus: null,
    trail: { action: 'updated', description: 'Document verified.' }
  },
    `Documents.restore(${JSON.stringify(actor)}, 1).then(r => assert.equal(r.status, 'verified'))`);
  assert.match(output, /ok/);
});

test('restore recovers the previously rejected state from the audit trail', () => {
  const output = sandbox({
    id: 1, status: 'archived', application_id: null, rejection_reason: 'Illegible scan', replacementStatus: null,
    trail: { action: 'updated', description: 'Document rejected.' }
  },
    `Documents.restore(${JSON.stringify(actor)}, 1).then(r => assert.equal(r.status, 'rejected'))`);
  assert.match(output, /ok/);
});
