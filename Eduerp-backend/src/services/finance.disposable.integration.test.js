'use strict';
// Opt-in test: creates a brand-new temporary MySQL datadir and never connects to eduerp_db.
// Run with RUN_DISPOSABLE_FINANCE_MYSQL=1 on a Windows machine with MySQL 8 installed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const mysql = require('mysql2/promise');

test('unified ledger on a disposable MySQL server', { skip: process.env.RUN_DISPOSABLE_FINANCE_MYSQL !== '1', timeout: 120000 }, async () => {
  const base = process.env.FINANCE_TEST_MYSQL_BASE || 'C:/Program Files/MySQL/MySQL Server 8.0';
  const exe = path.join(base, 'bin', 'mysqld.exe');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eduerp-finance-isolated-'));
  const data = path.join(dir, 'data'); fs.mkdirSync(data);
  const initialized = spawnSync(exe, ['--no-defaults', '--initialize-insecure', `--basedir=${base}`, `--datadir=${data}`], { windowsHide: true, encoding: 'utf8', timeout: 90000 });
  assert.equal(initialized.status, 0, initialized.stderr);
  const port = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const n = probe.address().port; probe.close(() => resolve(n)); }); });
  const server = spawn(exe, ['--no-defaults', `--basedir=${base}`, `--datadir=${data}`, `--port=${port}`, '--bind-address=127.0.0.1', '--console'], { windowsHide: true, stdio: 'ignore' });
  let pool;
  try {
    let bootstrap;
    for (let n = 0; n < 60; n++) {
      try { bootstrap = await mysql.createConnection({ host: '127.0.0.1', port, user: 'root' }); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 1000)); }
    }
    assert.ok(bootstrap, 'Disposable MySQL failed to start');
    const [[identity]] = await bootstrap.query('SELECT @@datadir AS datadir');
    assert.equal(path.resolve(identity.datadir).toLowerCase(), path.resolve(data).toLowerCase(), 'Refusing to use a different MySQL datadir');
    await bootstrap.query('CREATE DATABASE finance_test'); await bootstrap.end();
    pool = mysql.createPool({ host: '127.0.0.1', port, user: 'root', database: 'finance_test', multipleStatements: true, connectionLimit: 5 });
    if (process.env.FINANCE_FULL_SCHEMA_COPY === '1') {
      const source = require('../config/db');
      try {
        const [[identity]] = await source.query('SELECT DATABASE() AS name');
        assert.equal(identity.name, 'eduerp_db', 'Refusing to inspect a different source database');
        const [objects] = await source.query("SELECT TABLE_NAME,TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
        assert.ok(!objects.some(o => ['fee_dues','fee_payments','fee_events','fee_payment_events'].includes(o.TABLE_NAME)), 'Finance target or legacy event table already exists');
        assert.ok(objects.every(o => o.TABLE_TYPE === 'BASE TABLE'), 'Schema includes unsupported non-table objects');
        const [[counts]] = await source.query("SELECT (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()) triggers_n,(SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=DATABASE()) routines_n,(SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA=DATABASE()) events_n");
        assert.deepEqual([counts.triggers_n, counts.routines_n, counts.events_n], [0,0,0], 'Schema contains additional objects that must be copied');
        const conn = await pool.getConnection();
        try {
          await conn.query('SET FOREIGN_KEY_CHECKS=0');
          for (const object of objects) {
            const name = object.TABLE_NAME.replace(/`/g, '``');
            const [[definition]] = await source.query(`SHOW CREATE TABLE \`${name}\``);
            await conn.query(definition['Create Table']);
          }
          await conn.query('SET FOREIGN_KEY_CHECKS=1');
        } finally { conn.release(); }
        const [[copied]] = await pool.query("SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'");
        assert.equal(copied.n, objects.length); console.log(`Copied ${objects.length} source tables; no views, triggers, routines or events.`);
      } finally { await source.end(); }
    } else await pool.query(`CREATE TABLE institutional_identities (id BIGINT UNSIGNED PRIMARY KEY,full_name VARCHAR(150),status VARCHAR(20));
      CREATE TABLE courses (id BIGINT UNSIGNED PRIMARY KEY,name VARCHAR(150)); CREATE TABLE semesters (id BIGINT UNSIGNED PRIMARY KEY,name VARCHAR(80));
      CREATE TABLE students (id BIGINT UNSIGNED PRIMARY KEY,student_id VARCHAR(40),identity_id BIGINT UNSIGNED,course_id BIGINT UNSIGNED,semester_id BIGINT UNSIGNED,academic_year_id BIGINT UNSIGNED,status VARCHAR(20),enrollment_status VARCHAR(20));
      CREATE TABLE academic_years (id BIGINT UNSIGNED PRIMARY KEY,name VARCHAR(80)); CREATE TABLE users (id BIGINT UNSIGNED PRIMARY KEY);
      CREATE TABLE fee_structures (id BIGINT UNSIGNED PRIMARY KEY,name VARCHAR(150),course_id BIGINT UNSIGNED,academic_year_id BIGINT UNSIGNED,amount DECIMAL(12,2),status VARCHAR(20),effective_from DATE);
      CREATE TABLE fee_structure_revisions (id BIGINT UNSIGNED PRIMARY KEY,structure_id BIGINT UNSIGNED,new_amount DECIMAL(12,2),status VARCHAR(20),effective_from DATE);`);
    await pool.query(fs.readFileSync(path.join(__dirname, '../../database/migrations/134_unified_fee_payments.sql'), 'utf8'));
    const failure = await mysql.createConnection({ host:'127.0.0.1', port, user:'root', multipleStatements:true });
    try {
      await failure.query('CREATE DATABASE ddl_failure_test');
      await failure.query('SET FOREIGN_KEY_CHECKS=0');
      for (const name of ['students','academic_years','users','fee_structures']) {
        const [[definition]] = await pool.query(`SHOW CREATE TABLE \`${name}\``);
        await failure.query('USE ddl_failure_test');
        await failure.query(definition['Create Table']);
      }
      await failure.query('SET FOREIGN_KEY_CHECKS=1');
      await failure.query('CREATE TABLE fee_events (id INT PRIMARY KEY)');
      await assert.rejects(failure.query(fs.readFileSync(path.join(__dirname, '../../database/migrations/134_unified_fee_payments.sql'), 'utf8')), e => e.code === 'ER_TABLE_EXISTS_ERROR');
      const [remaining] = await failure.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA='ddl_failure_test' AND TABLE_NAME IN ('fee_dues','fee_payments')");
      assert.equal(remaining.length, 2, 'MySQL DDL partial-application behavior changed');
    } finally { await failure.end(); }
    if (process.env.FINANCE_FULL_SCHEMA_COPY === '1') await pool.query(`
      INSERT INTO roles (id,name) VALUES (1,'admin');
      INSERT INTO institutional_identities (id,role_id,full_name) VALUES (1,1,'Test Student'),(2,1,'Test Admin');
      INSERT INTO users (id,identity_id,password_hash,activated_at) VALUES (1,2,'test-only',NOW());
      INSERT INTO departments (id,code,name) VALUES (1,'TEST','Test Department');
      INSERT INTO courses (id,code,name,department_id,degree_type,duration_years,total_semesters) VALUES (1,'TEST','Test Program',1,'bachelor',4,8);
      INSERT INTO semesters (id,course_id,name,start_date,end_date) VALUES (1,1,'Semester 1','2020-01-01','2030-01-01');
      INSERT INTO academic_years (id,name,start_date,end_date) VALUES (1,'Test Year','2020-01-01','2030-01-01');
      INSERT INTO students (id,student_id,identity_id,department_id,course_id,semester_id,academic_year_id,admission_date) VALUES (1,'TEST-1',1,1,1,1,1,'2020-01-01');
      INSERT INTO fee_categories (id,name) VALUES (1,'Test Tuition');
      INSERT INTO fee_structures (id,name,category_id,course_id,academic_year_id,amount,status,effective_from) VALUES (1,'Tuition',1,1,1,90,'active','2020-01-01');
      INSERT INTO fee_structure_revisions (id,structure_id,previous_amount,new_amount,effective_from,reason) VALUES (1,1,90,100,'2020-02-01','Test revision');`);
    else await pool.query("INSERT INTO institutional_identities VALUES (1,'Test Student','active'); INSERT INTO courses VALUES (1,'Test Program'); INSERT INTO semesters VALUES (1,'Semester 1'); INSERT INTO students VALUES (1,'TEST-1',1,1,1,1,'active','enrolled'); INSERT INTO academic_years VALUES (1,'Test Year'); INSERT INTO users VALUES (1); INSERT INTO fee_structures VALUES (1,'Tuition',1,1,90,'active','2020-01-01'); INSERT INTO fee_structure_revisions VALUES (1,1,100,'scheduled','2020-02-01')");
    const dbPath = require.resolve('../config/db'); require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: pool };
    const ledger = require('./feeLedger.service'); const actor = { id: 1, role: 'admin', name: 'Test admin' };
    const generation = require('./feeDueGeneration.service');
    assert.equal(await generation.generate({ student_id:1, structure_id:1, due_date:'2027-01-01' }, actor), 1);
    const [[generatedDue]] = await pool.execute('SELECT structure_id,amount FROM fee_dues WHERE id=1');
    assert.equal(Number(generatedDue.structure_id),1); assert.equal(Number(generatedDue.amount),100);
    const input = (key, ref) => ({ due_id: 1, idempotency_key: key, amount: '60.00', mode: 'upi', reference_no: ref, paid_at: '2026-01-01 10:00:00' });
    const first = input('6c134868-15e8-489a-9e23-857d21041f53', 'R1');
    const second = input('8c134868-15e8-489a-9e23-857d21041f53', 'R2');
    const results = await Promise.allSettled([ledger.collect(first, actor), ledger.collect(second, actor)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(results.find(r => r.status === 'rejected').reason.status, 409);
    const winningInput = results[0].status === 'fulfilled' ? first : second;
    const winning = results.find(r => r.status === 'fulfilled').value;
    assert.equal((await ledger.collect(winningInput, actor)).id, winning.id);
    const history = require('../models/payment.model'); const collection = require('../models/feeCollection.model');
    const historyRows = await history.list({}); const collectionRows = await collection.listPayments({});
    assert.equal(historyRows.data[0].id, winning.id); assert.equal(collectionRows.data[0].id, winning.id);
    // API authentication is stubbed, while the routes, models and MySQL are real.
    const sessionPath = require.resolve('../middleware/session');
    require.cache[sessionPath] = { id:sessionPath, filename:sessionPath, loaded:true, exports:{
      authenticate:(req,res,next) => { req.auth={ id:1, role:req.headers['x-test-role'] || 'admin', name:'Test admin' }; next(); },
      authorize:role => (req,res,next) => req.auth.role === role ? next() : res.status(403).json({ success:false })
    }};
    const auditPath = require.resolve('../models/activityLog.model');
    require.cache[auditPath] = { id:auditPath, filename:auditPath, loaded:true, exports:{ record:async()=>{} } };
    const express = require('express'); const app = express(); app.use(express.json());
    app.use('/api/fee-collection', require('../routes/feeCollection.routes'));
    app.use('/api/payments', require('../routes/payment.routes'));
    const web = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
    try {
      const url = `http://127.0.0.1:${web.address().port}`;
      const denied = await fetch(`${url}/api/payments`, { headers:{ 'x-test-role':'faculty' } }); assert.equal(denied.status,403);
      const fromCollection = await fetch(`${url}/api/fee-collection`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(winningInput) });
      assert.equal(fromCollection.status,201); assert.equal((await fromCollection.json()).data.id,winning.id);
      const fromHistory = await fetch(`${url}/api/payments`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ studentId:1,dueId:1,idempotencyKey:winningInput.idempotency_key,amount:winningInput.amount,paymentMode:winningInput.mode,referenceNo:winningInput.reference_no,paidAt:winningInput.paid_at,status:'successful' }) });
      assert.equal(fromHistory.status,201); assert.equal((await fromHistory.json()).data.id,winning.id);
      const unauthorizedRefund = await fetch(`${url}/api/payments/${winning.id}/refund`, { method:'POST', headers:{'content-type':'application/json','x-test-role':'faculty'},body:JSON.stringify({reason:'Test refund'}) }); assert.equal(unauthorizedRefund.status,403);
      const refund = await fetch(`${url}/api/payments/${winning.id}/refund`, { method:'POST', headers:{'content-type':'application/json'},body:JSON.stringify({reason:'Test refund'}) }); assert.equal(refund.status,200);
    } finally { await new Promise(resolve => web.close(resolve)); }
    const [[due]] = await pool.execute('SELECT amount_paid FROM fee_dues WHERE id=1'); assert.equal(Number(due.amount_paid), 0);
    assert.equal((await history.list({ status:'refunded' })).data[0].id, winning.id);
    assert.equal((await collection.listPayments({ status:'refunded' })).data[0].id, winning.id);
    await assert.rejects(pool.execute("INSERT INTO fee_payments (due_id,student_id,receipt_no,idempotency_key,amount,mode,paid_at,outcome,created_by) SELECT due_id,student_id,receipt_no,?,amount,'cash',paid_at,outcome,created_by FROM fee_payments WHERE id=?", ['ac134868-15e8-489a-9e23-857d21041f53', winning.id]), e => e.code === 'ER_DUP_ENTRY');
    await assert.rejects(ledger.collect({ ...input('bc134868-15e8-489a-9e23-857d21041f53', 'R4'), amount:'5.00' }, { ...actor, name:'x'.repeat(200) }));
    const [[afterRollback]] = await pool.execute('SELECT amount_paid FROM fee_dues WHERE id=1'); assert.equal(Number(afterRollback.amount_paid), 0);
    const failed = await ledger.collect({ ...input('9c134868-15e8-489a-9e23-857d21041f53', 'R3'), status: 'failed' }, actor); assert.equal(failed.receipt_no, null);
    const [[after]] = await pool.execute('SELECT amount_paid FROM fee_dues WHERE id=1'); assert.equal(Number(after.amount_paid), 0);
    const [[events]] = await pool.execute("SELECT COUNT(*) n FROM fee_events WHERE action IN ('payment_refunded','payment_failed')"); assert.equal(events.n, 2);
    const reversal = await ledger.collect({ ...input('cc134868-15e8-489a-9e23-857d21041f53', 'R5'), amount:'30.00' }, actor);
    await ledger.reverse(reversal.id, 'Test reversal', 'reversed', actor);
    const [[afterReversal]] = await pool.execute('SELECT amount_paid FROM fee_dues WHERE id=1'); assert.equal(Number(afterReversal.amount_paid), 0);
  } finally {
    if (pool) { await pool.query('SHUTDOWN').catch(() => {}); await pool.end().catch(() => {}); }
    server.kill();
  }
});
