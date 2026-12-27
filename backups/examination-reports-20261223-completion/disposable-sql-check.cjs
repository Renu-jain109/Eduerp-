'use strict';
// Synthetic fixture only. Refuse to create a schema unless the private server identity matches.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const mysql = require('../../Eduerp-backend/node_modules/mysql2/promise');
const backend = path.resolve(__dirname, '../../Eduerp-backend');
const home = fs.readFileSync(path.join(__dirname, 'disposable-home.txt'), 'utf8').trim();
const normalize = s => s.replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();
const dbName = 'eduerp_test_exam_' + require('node:crypto').randomBytes(6).toString('hex');
(async () => {
  let control, pool;
  try {
    control = await mysql.createConnection({host:'127.0.0.1',port:33991,user:'root',password:'',connectTimeout:5000});
    const [[identity]] = await control.query('SELECT @@port AS port, @@datadir AS datadir');
    if (identity.port !== 33991 || normalize(identity.datadir) !== normalize(home + '/data')) throw new Error('Private server identity mismatch; no fixture written');
    const [[exists]] = await control.query('SELECT COUNT(*) AS n FROM information_schema.schemata WHERE schema_name=?', [dbName]);
    if (Number(exists.n)) throw new Error('Test schema already exists; refusing to overwrite it');
    await control.query(`CREATE DATABASE \`${dbName}\``);
    await control.query(`USE \`${dbName}\``);
    const statements = [
      'CREATE TABLE academic_years (id INT PRIMARY KEY, name VARCHAR(30), start_date DATE, is_current INT, status VARCHAR(20))',
      'CREATE TABLE departments (id INT PRIMARY KEY, name VARCHAR(100))',
      'CREATE TABLE courses (id INT PRIMARY KEY, name VARCHAR(100), department_id INT)',
      'CREATE TABLE semesters (id INT PRIMARY KEY, semester_number INT)',
      'CREATE TABLE examinations (id INT PRIMARY KEY, title VARCHAR(100), code VARCHAR(30), exam_type VARCHAR(30), status VARCHAR(20), academic_year_id INT, course_id INT, semester_id INT, parent_examination_id INT NULL)',
      'CREATE TABLE subjects (id INT PRIMARY KEY, code VARCHAR(30), name VARCHAR(100))',
      'CREATE TABLE course_subjects (id INT PRIMARY KEY, subject_id INT)',
      'CREATE TABLE examination_schedules (id INT PRIMARY KEY, examination_id INT, course_subject_id INT, max_marks DECIMAL(6,2), passing_marks DECIMAL(6,2), exam_date DATE)',
      'CREATE TABLE examination_results (id INT PRIMARY KEY, examination_id INT, student_id INT, status VARCHAR(20))',
      'CREATE TABLE examination_marks (id INT PRIMARY KEY, result_id INT, schedule_id INT, marks_obtained DECIMAL(6,2) NULL, attendance_status VARCHAR(20), is_absent INT, approved_at DATETIME NULL)',
      'CREATE TABLE institutional_identities (id INT PRIMARY KEY, full_name VARCHAR(100))',
      'CREATE TABLE students (id INT PRIMARY KEY, identity_id INT, student_id VARCHAR(30))',
      'CREATE TABLE examination_report_runs (id INT PRIMARY KEY AUTO_INCREMENT, report_type VARCHAR(30), format VARCHAR(10), academic_year_id INT NULL, examination_id INT NULL, filters JSON, label VARCHAR(255), row_count INT, generated_by INT NULL, generated_by_name VARCHAR(100), created_at DATETIME DEFAULT CURRENT_TIMESTAMP)',
      "INSERT INTO academic_years VALUES (1,'Fixture year','2026-01-01',1,'active')",
      "INSERT INTO departments VALUES (1,'Fixture department')",
      "INSERT INTO courses VALUES (1,'Fixture course',1)",
      'INSERT INTO semesters VALUES (1,1)',
      "INSERT INTO examinations VALUES (1,'Fixture exam','TEST-1','end_semester','completed',1,1,1,NULL)",
      "INSERT INTO subjects VALUES (1,'T1','Fixture subject')",
      'INSERT INTO course_subjects VALUES (1,1)',
      "INSERT INTO examination_schedules VALUES (1,1,1,50,20,'2026-04-01')",
      "INSERT INTO institutional_identities VALUES (1,'Zero score'),(2,'Pending score'),(3,'Absent student')",
      "INSERT INTO students VALUES (1,1,'A'),(2,2,'B'),(3,3,'C')",
      "INSERT INTO examination_results VALUES (1,1,1,'draft'),(2,1,2,'draft'),(3,1,3,'draft')",
      "INSERT INTO examination_marks VALUES (1,1,1,0,'present',0,'2026-04-02'),(2,2,1,40,'present',0,NULL),(3,3,1,NULL,'absent',1,'2026-04-02')",
      `INSERT INTO examination_report_runs (report_type,format,academic_year_id,examination_id,filters,label,row_count,generated_by_name,created_at) VALUES ('subject','csv',1,1,'{"department_id":1,"course_id":1,"semester_number":1,"publication":"unpublished"}','fixture',1,'fixture','2026-04-02')`,
    ];
    for (const sql of statements) await control.query(sql);
    Object.assign(process.env,{DB_HOST:'127.0.0.1',DB_PORT:'33991',DB_USER:'root',DB_PASSWORD:'',DB_NAME:dbName,TEST_DB_HOST:'127.0.0.1',TEST_DB_PORT:'33991',TEST_DB_USER:'root',TEST_DB_PASSWORD:'',TEST_DB_NAME:dbName});
    const guard = require(path.join(backend, 'src/tests/support/disposableDb'));
    const resolved = guard.resolve();
    if (!resolved.ok) throw new Error(resolved.reason);
    pool = require(path.join(backend, 'src/config/db'));
    await guard.assertConnected(pool, resolved.config);
    const model = require(path.join(backend, 'src/models/examinationReports.model'));
    const q={academic_year_id:1,department_id:1,course_id:1,semester_number:1,publication:'unpublished'};
    const subjects = await model.subjects(q);
    assert.deepEqual([subjects.data[0].appeared,subjects.data[0].passed,subjects.data[0].failed,subjects.data[0].absent,subjects.data[0].avg_score],[1,0,1,1,0]);
    const bands = await model.distribution(q);
    assert.deepEqual(bands.data[0].bands,[1,0,0,0,0]);
    const overview = await model.overview(q);
    assert.equal(overview.cards.pass_rate.value,0);
    const history = await model.runs({...q,examination_id:1});
    assert.equal(history.pagination.total,1);
    assert.equal((await model.runs({...q,department_id:2})).pagination.total,0);
    assert.equal((await model.performers(q)).pagination.total,1);
    const prepared=await model.generate('subject','csv',q,{id:1,name:'Fixture admin'});
    assert.equal(prepared.run.row_count,1);
    assert.deepEqual([prepared.rows[0].appeared,prepared.rows[0].failed,prepared.rows[0].avg_score],[1,1,0]);
    assert.equal((await model.runs(q)).pagination.total,2);
    console.log('PASS isolated SQL: approved zero, pending exclusion, approved absence, score buckets, filter-scoped history, provisional ranking input, and report preparation.');
  } catch (e) { console.error('Isolated SQL check failed:',e.stack || e.message); process.exitCode=1; }
  finally { if(pool) await pool.end(); if(control) await control.end(); }
})();
