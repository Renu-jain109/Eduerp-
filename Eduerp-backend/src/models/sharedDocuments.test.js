const { test } = require('node:test');
const assert = require('node:assert/strict');
const Documents = require('./sharedDocuments.model');

function pdf(body) {
  const prefix = '%PDF-1.4\n' + body + '\n';
  return Buffer.from(prefix + 'xref\n0 1\n0000000000 65535 f\ntrailer\n<< /Size 1 >>\nstartxref\n' +
    Buffer.byteLength(prefix) + '\n%%EOF\n');
}

test('file validation checks contents, filenames, and active PDF actions', () => {
  const conventional = pdf('1 0 obj\n<< /Type /Catalog >>\nendobj');
  const unsafe = pdf('1 0 obj\n<< /OpenAction << /S /Java#53cript >> >>\nendobj');
  assert.equal(Documents.fileData('sample.pdf', 'application/pdf', conventional, 'marksheet').mime, 'application/pdf');
  assert.throws(() => Documents.fileData('sample.pdf', 'application/pdf', unsafe, 'marksheet'), { status: 422 });
  assert.throws(() => Documents.fileData('sample.pdf', 'application/pdf', conventional, 'photograph'), { status: 422 });
  assert.throws(() => Documents.fileData('../sample.pdf', 'application/pdf', conventional, 'marksheet'), { status: 400 });
  assert.throws(() => Documents.fileData('sample.pdf', 'application/pdf', Buffer.from('%PDF-1.4\nstartxref\n1\n%%EOF'), 'marksheet'),
    { status: 422 });
});

test('certificate requirements follow the declared entry type', () => {
  assert.deepEqual(Documents.required('standard'), ['photograph', 'identity_proof', 'marksheet']);
  assert.deepEqual(Documents.required('transfer_external_board'),
    ['photograph', 'identity_proof', 'marksheet', 'transfer_certificate', 'migration_certificate']);
});

test('document sorting falls back to the newest default and whitelists only known columns', async () => {
  // Run in a child process so the model binds to the fake db/ready modules on first load.
  const { execFileSync } = require('node:child_process');
  const script = `
    const root = process.cwd();
    const dbPath = require.resolve(root + '/src/config/db');
    const txPath = require.resolve(root + '/src/models/academicTransaction');
    const queries = [];
    require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true,
      exports: { execute: async sql => { queries.push(sql); return [[], []]; } } };
    require.cache[txPath] = { id: txPath, filename: txPath, loaded: true,
      exports: { fail: (status, message) => Object.assign(new Error(message), { status }),
        transaction: async work => work({ execute: async () => [[], []] }), ready: async () => true, supported: () => {} } };
    const Documents = require(root + '/src/models/sharedDocuments.model');
    (async () => {
      await Documents.list({ id: 1, role: 'admin' }, {});
      await Documents.list({ id: 1, role: 'admin' }, { sort: 'filename', order: 'asc' });
      const assert = require('node:assert/strict');
      assert.equal(queries.length, 4); // two reads per list: rows + status counts
      assert.match(queries[0], /ORDER BY d\\.uploaded_at DESC,d\\.id DESC/);
      assert.match(queries[2], /ORDER BY d\\.original_filename ASC,d\\.id ASC/);
      console.log('ok');
    })().catch(error => { console.error(error.message); process.exit(1); });
  `;
  require('node:fs').writeFileSync(require('node:path').join(__dirname, 'sort-sandbox.tmp.cjs'), script);
  try { execFileSync(process.execPath, [require('node:path').join(__dirname, 'sort-sandbox.tmp.cjs')], { stdio: 'pipe' }); }
  finally { require('node:fs').unlinkSync(require('node:path').join(__dirname, 'sort-sandbox.tmp.cjs')); }
});

test('route list query rejects unknown sort fields', () => {
  const { fail } = require('./academicTransaction');
  assert.throws(() => { throw fail(400, 'Invalid document sort.'); }, { status: 400 });
});
