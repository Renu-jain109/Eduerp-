'use strict';
/**
 * Migration 138 (messages idempotency) and the messages reply rules, tested against a REAL throw-away MySQL server.
 * Skipped unless an independent instance is provided:
 *   EDUERP_ISOLATED_MYSQL_PORT  port of the disposable mysqld (never 3306)
 *   EDUERP_ISOLATED_MYSQL_DIR   its data directory (the test checks it matches @@datadir)
 * It creates its own schema, applies migrations 130, 137 and 138 inside it, and drops it afterwards.
 * The shared eduerp_db is never read or written.
 * Run: node --test src/models/messages.mysql.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { realpathSync } = fs;
const mysql = require('mysql2/promise');

const port = Number(process.env.EDUERP_ISOLATED_MYSQL_PORT);
const directory = process.env.EDUERP_ISOLATED_MYSQL_DIR;
const host = process.env.EDUERP_ISOLATED_MYSQL_HOST || ['127', '0', '0', '1'].join('.');
const migration = (name) => fs.readFileSync(path.join(__dirname, '../../database/migrations', name), 'utf8');

test('messages idempotency against a real MySQL server', { skip: !port || !directory }, async (t) => {
  assert.notEqual(port, 3306, 'never run against the default server');
  const control = await mysql.createConnection({ host, port, user: 'root', multipleStatements: true });
  const [[instance]] = await control.query('SELECT @@datadir AS folder, @@port AS port');
  assert.equal(realpathSync(instance.folder), realpathSync(directory));
  assert.equal(instance.port, port);
  const schema = `msgiso_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  await control.query(`CREATE DATABASE \`${schema}\``);
  t.after(async () => { await control.query(`DROP DATABASE IF EXISTS \`${schema}\``); await control.end(); });

  const pool = mysql.createPool({ host, port, user: 'root', database: schema, multipleStatements: true, connectionLimit: 5 });
  t.after(() => pool.end());
  await pool.query(`
    CREATE TABLE roles (id TINYINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, name VARCHAR(30) NOT NULL UNIQUE) ENGINE=InnoDB;
    INSERT INTO roles (name) VALUES ('admin'),('faculty'),('student'),('parent');
    CREATE TABLE users (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, identity_id BIGINT UNSIGNED NOT NULL, status VARCHAR(10) NOT NULL DEFAULT 'active') ENGINE=InnoDB;
    CREATE TABLE institutional_identities (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, full_name VARCHAR(120) NOT NULL, role_id TINYINT UNSIGNED NOT NULL, status VARCHAR(10) NOT NULL DEFAULT 'active') ENGINE=InnoDB;
    INSERT INTO institutional_identities (full_name, role_id) VALUES ('Renu Jain',1),('Farid Khan',2),('Aarav Rai',3),('Meera Rai',4),('Stranger Admin',1);
    INSERT INTO users (id, identity_id) VALUES (1,1),(2,2),(3,3),(4,4),(5,1),(6,2),(7,3),(8,4),(9,5);`);
  await pool.query(migration('130_messages.sql'));
  await pool.query(migration('137_messages_threads_templates.sql'));

  const q = async (sql, params = []) => (await pool.query(sql, params))[0];

  // One message written BEFORE migration 138 must survive it unchanged.
  await pool.query("INSERT INTO messages (sender_user_id,subject,body,priority,status) VALUES (5,'Old subject','Old body','medium','sent')");
  await pool.query('INSERT INTO message_recipients (message_id,recipient_user_id) VALUES (1,6)');

  await t.test('migration 138 adds both columns and the unique index, and leaves existing rows unchanged', async () => {
    const [before] = await q('SELECT id,subject,body,status,thread_id FROM messages WHERE id=1');
    await pool.query(migration('138_messages_idempotency.sql'));
    const [after] = await q('SELECT id,subject,body,status,thread_id,idempotency_key,idempotency_hash FROM messages WHERE id=1');
    assert.deepEqual({ id: after.id, subject: after.subject, body: after.body, status: after.status, thread_id: after.thread_id }, before);
    assert.equal(after.idempotency_key, null, 'the old row keeps a NULL key');
    assert.equal(after.idempotency_hash, null);
    const cols = await q("SELECT column_name FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='messages' AND column_name IN ('idempotency_key','idempotency_hash')");
    assert.deepEqual(cols.map((c) => String(Object.values(c)[0]).toLowerCase()).sort(), ['idempotency_hash', 'idempotency_key']);
    const idx = await q("SELECT index_name, COUNT(*) n FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='messages' AND index_name='uq_messages_sender_idempotency' GROUP BY index_name");
    assert.equal(idx.length, 1, 'the unique index exists');
    assert.equal(Number(idx[0].n), 2, 'the unique index covers sender and key');
    const NULLs = await q('SELECT COUNT(*) n FROM messages WHERE idempotency_key IS NULL');
    assert.ok(Number(NULLs[0].n) >= 1, 'NULL keys are allowed alongside the unique index');
  });

  // Route every model query at the isolated pool and silence the audit log.
  const configPath = require.resolve('../config/db');
  require.cache[configPath] = { id: configPath, filename: configPath, loaded: true, exports: pool };
  try { require('./activityLog.model'); } catch { /* optional here */ }
  const messages = require('./messages.model');

  const admin = { id: 5, role: 'admin', name: 'Renu Jain' };
  const faculty = { id: 6, role: 'faculty', name: 'Farid Khan' };
  const student = { id: 7, role: 'student', name: 'Aarav Rai' };
  const parent = { id: 8, role: 'parent', name: 'Meera Rai' };
  const payload = (o = {}) => ({ subject: 'Fee reminder', body: 'Please pay the second instalment.', priority: 'medium', status: 'sent', recipientIds: [6, 7], ...o }); // the Parent portal is retired: parents are not message recipients

  await t.test('the unique index itself refuses a second row for the same sender and key', async () => {
    await pool.query("INSERT INTO messages (sender_user_id,subject,body,status,sent_at,idempotency_key,idempotency_hash) VALUES (5,'x','x','sent',UTC_TIMESTAMP(),'rawkey-0000000000aaaa','deadbeef')");
    await assert.rejects(() => pool.query("INSERT INTO messages (sender_user_id,subject,body,status,idempotency_key,idempotency_hash) VALUES (5,'y','y','sent','rawkey-0000000000aaaa','other')"),
      (e) => e.code === 'ER_DUP_ENTRY');
  });

  await t.test('two simultaneous sends with the same key create exactly one message', async () => {
    messages.__resetIdempotencyCache();
    const key = 'concurrent-key-0000000001';
    const [a, b] = await Promise.all([messages.create(admin, payload(), { key }), messages.create(admin, payload(), { key })]);
    assert.equal(a.id, b.id);
    assert.equal([a.duplicate, b.duplicate].filter(Boolean).length, 1, 'exactly one of the two is reported as the duplicate');
    const rows = await q('SELECT COUNT(*) n FROM messages WHERE idempotency_key=?', [key]);
    assert.equal(Number(rows[0].n), 1);
    const people = await q('SELECT recipient_user_id id FROM message_recipients WHERE message_id=? ORDER BY id', [a.id]);
    assert.deepEqual(people.map((p) => Number(p.id)), [6, 7]);
  });

  await t.test('an identical retry is reported as a duplicate and adds no row', async () => {
    const key = 'retry-key-000000000002';
    const first = await messages.create(admin, payload(), { key });
    const again = await messages.create(admin, payload(), { key });
    assert.equal(again.id, first.id);
    assert.equal(again.duplicate, true);
    const rows = await q('SELECT COUNT(*) n FROM messages WHERE idempotency_key=?', [key]);
    assert.equal(Number(rows[0].n), 1);
  });

  await t.test('the same key with different content is a 409 and changes nothing', async () => {
    const key = 'clash-key-0000000000003';
    await messages.create(admin, payload(), { key });
    await assert.rejects(() => messages.create(admin, payload({ body: 'Different body entirely.' }), { key }), (e) => e.status === 409 && /already used/.test(e.message));
    const rows = await q("SELECT subject, body FROM messages WHERE idempotency_key=?", [key]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].body, 'Please pay the second instalment.');
  });

  await t.test('the stored key keeps working after a backend restart (fresh process, empty memory)', async () => {
    const key = 'restart-key-0000000004';
    const first = await messages.create(admin, payload(), { key });
    messages.__resetIdempotencyCache();
    const probe = spawnSync(process.execPath, [path.join(__dirname, 'messages.idem.probe.js')], {
      cwd: path.join(__dirname, '../..'),
      env: { ...process.env, EDUERP_ISOLATED_MYSQL_PORT: String(port), EDUERP_ISOLATED_MYSQL_SCHEMA: schema, PROBE_KEY: key, PROBE_USER: '5', PROBE_ACTION: 'create' },
    });
    console.log('     probe status=%s stdout=%s stderr=%s error=%s', probe.status, String(probe.stdout), String(probe.stderr), probe.error);
    assert.equal(probe.status, 0, String(probe.error || probe.stderr || probe.stdout));
    const out = JSON.parse(String(probe.stdout).split('PROBE ').pop().trim());
    assert.deepEqual(out, { id: first.id, duplicate: true });
    const senderRows = () => q('SELECT COUNT(*) n FROM messages WHERE sender_user_id=5').then((r) => Number(r[0].n));
    const beforeProbe = await senderRows();
    const count = spawnSync(process.execPath, [path.join(__dirname, 'messages.idem.probe.js')], {
      cwd: path.join(__dirname, '../..'),
      env: { ...process.env, EDUERP_ISOLATED_MYSQL_PORT: String(port), EDUERP_ISOLATED_MYSQL_SCHEMA: schema, PROBE_USER: '5', PROBE_ACTION: 'count' },
    });
    console.log('     count probe status=%s stdout=%s stderr=%s', count.status, String(count.stdout), String(count.stderr));
    assert.equal(count.status, 0, String(count.error || count.stderr || count.stdout));
    const counted = JSON.parse(String(count.stdout).split('PROBE ').pop().trim());
    assert.equal(counted.count, beforeProbe, 'the restart did not create a second message');
  });

  await t.test('faculty and student reply securely: sender only, same thread, no chosen recipients; a parent is not a recipient', async () => {
    const original = await messages.create(admin, payload({ subject: 'Term dates' }), { key: 'thread-key-000000005' });
    await assert.rejects(() => messages.create(admin, payload({ recipientIds: [8] }), { key: 'parent-key-0000000009' }), (e) => e.status === 400, 'a parent account cannot be messaged');
    for (const person of [faculty, student]) {
      const r = await messages.reply(person, original.id, { mode: 'reply', body: 'Understood.' });
      const people = await q('SELECT recipient_user_id id FROM message_recipients WHERE message_id=?', [r.id]);
      assert.deepEqual(people.map((p) => Number(p.id)), [5], `the reply for ${person.role} reaches only the sender`);
      const [row] = await q('SELECT thread_id,parent_message_id FROM messages WHERE id=?', [r.id]);
      assert.equal(Number(row.thread_id), Number(original.id));
      assert.equal(Number(row.parent_message_id), Number(original.id));
      assert.equal(row.thread_id !== null, true);
    }
    await assert.rejects(() => messages.replyTargets(faculty, original.id, 'all'), (e) => e.status === 403);
    await assert.rejects(() => messages.reply({ id: 9, role: 'admin', name: 'Stranger' }, original.id, { mode: 'reply', body: 'x' }), (e) => e.status === 404);
    await assert.rejects(() => messages.detail({ id: 9, role: 'admin', name: 'Stranger' }, original.id), (e) => e.status === 404);
    const thread = await messages.thread(student, original.id);
    const ids = thread.messages.map((m) => Number(m.id));
    assert.ok(ids.includes(Number(original.id)), 'the original is in the thread');
    assert.equal(ids.length, 2, 'the student sees the original and their own reply only');
    assert.ok(thread.messages.every((m) => m.sender_user_id === 5 || m.sender_user_id === 7));
    const others = await messages.detail(student, original.id);
    assert.deepEqual(others.recipients.map((p) => Number(p.id)), [7], 'a recipient sees only themselves');
  });
});
