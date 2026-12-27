#!/usr/bin/env node
'use strict';
/**
 * Fails when a file that must never be committed is staged (or tracked): database dumps, .env files, private keys, real password
 * hashes. Used by the optional pre-commit hook (.githooks/pre-commit) and by `npm run check:sensitive`.
 *
 *   node scripts/check-sensitive-files.js            checks every tracked file
 *   node scripts/check-sensitive-files.js --staged   checks only files staged for the next commit
 *
 * It prints file names and the rule that matched. It never prints file contents.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');
const staged = process.argv.includes('--staged');
const git = (...args) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const MIGRATION = /^Eduerp-backend\/database\/(migrations|proposed|archived-migrations)\/\d{3}_[\w.-]+\.sql$/;
const NAME_RULES = [
  [/(^|\/)\.env($|\.)(?!example$|test\.example$)/, 'environment file'],
  [/(^|\/)qa-db\.env$/, 'QA database credentials'],
  [/\.(pem|key|pfx|p12|jks|keystore)$/i, 'private key or certificate'],
  [/(^|\/)id_(rsa|ed25519|ecdsa)$/, 'SSH private key'],
  [/\.(sql\.gz|sql\.zip|dump|bak|sqlite3?|db)$/i, 'database dump or backup'],
  [/\.sql\.sha256$/i, 'backup checksum next to a dump'],
];
const SIZE_LIMIT = 5 * 1024 * 1024;
// Reviewed exceptions: file -> rule. auth.controller.js holds a dummy bcrypt hash that equalises login timing for unknown accounts.
const ALLOWED = { 'Eduerp-backend/src/controllers/auth.controller.js': ['bcrypt password hash'] };

function problems(file) {
  const found = [];
  for (const [re, why] of NAME_RULES) if (re.test(file)) found.push(why);
  const full = path.join(REPO, file);
  // A file deleted from the working tree but still in the index is still a committed file: read it from the index.
  let buffer;
  if (fs.existsSync(full) && fs.statSync(full).isFile()) buffer = fs.readFileSync(full);
  else { try { buffer = execFileSync('git', ['show', ':' + file], { cwd: REPO, maxBuffer: 64 * 1024 * 1024 }); } catch { return found; } }
  const size = buffer.length;
  if (/\.sql$/i.test(file) && !MIGRATION.test(file)) {
    const head = buffer.toString('utf8');
    // A schema-only snapshot is fine; a dump with data (INSERT statements) is not.
    if (/^INSERT INTO/m.test(head)) found.push('SQL file with INSERT data outside the migrations folders (database dump)');
  }
  if (size <= SIZE_LIMIT && !/\.(png|jpe?g|gif|webp|svg|ico|pdf|woff2?|ttf|zip|gz)$/i.test(file) && !/(\.test\.|\.spec\.|\/tests?\/)/.test(file)) {
    const text = buffer.toString('utf8');
    if (/\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}/.test(text)) found.push('bcrypt password hash');
    if (/-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/.test(text)) found.push('private key block');
  }
  if (size > SIZE_LIMIT && /\.(sql|json|csv|xlsx?)$/i.test(file)) found.push(`large data file (${Math.round(size / 1048576)} MB)`);
  return found;
}

const files = git(...(staged ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR'] : ['ls-files'])).split('\n').map((s) => s.trim()).filter(Boolean);
let bad = 0;
for (const file of files) {
  const found = problems(file).filter((why) => !(ALLOWED[file] || []).includes(why));
  if (found.length) { bad++; console.error(`BLOCKED  ${file}  [${[...new Set(found)].join('; ')}]`); }
}
if (bad) {
  console.error(`\n${bad} file(s) must not be committed. Remove them from the index (git rm --cached <file>) and keep them outside the repository.`);
  process.exit(1);
}
console.log(`Sensitive-file check passed (${files.length} ${staged ? 'staged' : 'tracked'} files).`);
