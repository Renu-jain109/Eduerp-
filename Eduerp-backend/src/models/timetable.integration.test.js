const { test } = require('node:test');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const { readFileSync, realpathSync } = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');

const port = Number(process.env.EDUERP_TIMETABLE_TEST_PORT);
const directory = process.env.EDUERP_TIMETABLE_TEST_DIR;
test('isolated timetable publication, conflicts, periods and attendance protection', { skip: !port || !directory }, async t => {
  const control = await mysql.createConnection({ host: '127.0.0.1', port, user: 'root', multipleStatements: true });
  t.after(() => control.end());
  const [[instance]] = await control.query('SELECT @@datadir folder, @@port port');
  assert.equal(realpathSync(instance.folder), realpathSync(directory));
  assert.match(instance.folder, /eduerp-timetable-mysql-/);
  assert.notEqual(instance.port, 3306);
  const schema = 'timetable_' + randomUUID().replaceAll('-', '');
  await control.query('CREATE DATABASE ' + schema);
  await control.query('USE ' + schema);
  await control.query(`
    CREATE TABLE academic_years (id BIGINT UNSIGNED PRIMARY KEY, name VARCHAR(30), status VARCHAR(20), start_date DATE, end_date DATE);
    CREATE TABLE roles (id BIGINT UNSIGNED PRIMARY KEY, name VARCHAR(20));
    CREATE TABLE institutional_identities (id BIGINT UNSIGNED PRIMARY KEY, full_name VARCHAR(50), status VARCHAR(20), role_id BIGINT UNSIGNED);
    CREATE TABLE users (id BIGINT UNSIGNED PRIMARY KEY, identity_id BIGINT UNSIGNED, status VARCHAR(20), activated_at DATETIME);
    CREATE TABLE auth_sessions (id VARCHAR(64) PRIMARY KEY, user_id BIGINT UNSIGNED, expires_at DATETIME, revoked_at DATETIME NULL);
    CREATE TABLE students (id BIGINT UNSIGNED PRIMARY KEY, identity_id BIGINT UNSIGNED, student_id VARCHAR(20), status VARCHAR(20), enrollment_status VARCHAR(20), section_id BIGINT UNSIGNED, course_id BIGINT UNSIGNED, semester_id BIGINT UNSIGNED, academic_year_id BIGINT UNSIGNED, batch_id BIGINT UNSIGNED);
    CREATE TABLE departments (id BIGINT UNSIGNED PRIMARY KEY, status VARCHAR(20));
    CREATE TABLE faculty (id BIGINT UNSIGNED PRIMARY KEY, identity_id BIGINT UNSIGNED, department_id BIGINT UNSIGNED, status VARCHAR(20), employment_status VARCHAR(20));
    CREATE TABLE courses (id BIGINT UNSIGNED PRIMARY KEY, name VARCHAR(50), department_id BIGINT UNSIGNED, status VARCHAR(20));
    CREATE TABLE semesters (id BIGINT UNSIGNED PRIMARY KEY, name VARCHAR(50), status VARCHAR(20));
    CREATE TABLE subjects (id BIGINT UNSIGNED PRIMARY KEY, name VARCHAR(50), code VARCHAR(20), department_id BIGINT UNSIGNED, status VARCHAR(20));
    CREATE TABLE course_subjects (id BIGINT UNSIGNED PRIMARY KEY, course_id BIGINT UNSIGNED, semester_id BIGINT UNSIGNED, subject_id BIGINT UNSIGNED, status VARCHAR(20));
    CREATE TABLE sections (id BIGINT UNSIGNED PRIMARY KEY, name VARCHAR(20), course_id BIGINT UNSIGNED, semester_id BIGINT UNSIGNED, academic_year_id BIGINT UNSIGNED, status VARCHAR(20));
    CREATE TABLE batches (id BIGINT UNSIGNED PRIMARY KEY, name VARCHAR(20), section_id BIGINT UNSIGNED, status VARCHAR(20));
    CREATE TABLE subject_allocations (id BIGINT UNSIGNED PRIMARY KEY, faculty_id BIGINT UNSIGNED, course_subject_id BIGINT UNSIGNED, section_id BIGINT UNSIGNED, batch_id BIGINT UNSIGNED, status VARCHAR(20));
    CREATE TABLE attendance_sessions (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, allocation_id BIGINT UNSIGNED, session_date DATE, created_by BIGINT UNSIGNED, UNIQUE KEY (allocation_id,session_date));
    CREATE TABLE attendance_records (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, session_id BIGINT UNSIGNED, student_id BIGINT UNSIGNED, status VARCHAR(20), UNIQUE KEY (session_id,student_id));
    CREATE TABLE activity_log (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, performed_by BIGINT UNSIGNED, performer_name VARCHAR(80), module VARCHAR(80), action VARCHAR(30), entity_id BIGINT UNSIGNED, entity_label VARCHAR(100), description VARCHAR(255));
    INSERT INTO academic_years VALUES (1,'2030','active','2030-01-01','2030-12-31');
    INSERT INTO roles VALUES (1,'faculty'),(2,'student'),(3,'admin');
    INSERT INTO institutional_identities VALUES (1,'Teacher','active',1),(2,'Student','active',2),(3,'Other','active',2),(4,'Second Teacher','active',1),(5,'Admin','active',3),(6,'Parent','active',2);
    INSERT INTO users VALUES (1,1,'active',NOW()),(2,2,'active',NOW()),(3,3,'active',NOW()),(4,5,'active',NOW()),(5,6,'active',NOW());
    INSERT INTO students VALUES (1,2,'S1','active','enrolled',1,1,1,1,NULL),(2,3,'S2','active','enrolled',99,1,1,1,NULL);
    INSERT INTO departments VALUES (1,'active');
    INSERT INTO faculty VALUES (1,1,1,'active','active'),(2,4,1,'active','active');
    INSERT INTO courses VALUES (1,'Course',1,'active');
    INSERT INTO semesters VALUES (1,'Semester','active');
    INSERT INTO subjects VALUES (1,'Subject','S',1,'active');
    INSERT INTO course_subjects VALUES (1,1,1,1,'active');
    INSERT INTO sections VALUES (1,'A',1,1,1,'active'),(2,'B',1,1,1,'active');
    INSERT INTO subject_allocations VALUES (1,1,1,1,NULL,'active'),(2,2,1,1,NULL,'active'),(3,2,1,2,NULL,'active'),(4,1,1,2,NULL,'active');
  `);
  for (const migration of ['082_timetable.sql', '083_timetable_effective_dates.sql', '106_timetable_publication.sql', '107_timetable_periods.sql', '108_attendance_timetable_link.sql']) {
    await control.query(readFileSync(join(__dirname, '../../database/migrations', migration), 'utf8').replace(/^\uFEFF/, ''));
  }
  const pool = mysql.createPool({ host: '127.0.0.1', port, user: 'root', database: schema, connectionLimit: 5 });
  t.after(() => pool.end());
  const config = require.resolve('../config/db');
  require.cache[config] = { id: config, filename: config, loaded: true, exports: pool };
  const model = require('./timetable.model');
  const periods = require('./timetablePeriods.model');
  const attendance = require('./attendance.model');
  const slot = { allocation_id: 1, weekday: 1, start_time: '09:00', end_time: '10:00', room: 'A', session_type: 'theory', effective_from: '2030-01-01', effective_to: '2030-12-31', publication_status: 'draft' };
  const admin = { id: 1, role: 'admin', name: 'Admin' };
  await periods.replace(1, [{ weekday: 1, start_time: '09:00', end_time: '10:00', is_break: false }], admin);
  const first = await model.change(null, slot, null, admin);
  const second = await model.change(null, slot, null, admin);
  await assert.rejects(model.change(null, { ...slot, effective_from: '2031-01-01', effective_to: null }, null, admin), { status: 400 });
  assert.equal((await model.list({ role: 'student', id: 2 }, {})).length, 0);
  const results = await Promise.allSettled([model.change(first, {}, 'publish', admin), model.change(second, {}, 'publish', admin)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.status, 409);
  const published = results[0].status === 'fulfilled' ? first : second;
  assert.equal((await model.list({ role: 'student', id: 2 }, {})).length, 1);
  assert.equal((await model.list({ role: 'student', id: 3 }, {})).length, 0);
  assert.equal((await model.list({ role: 'faculty', id: 1 }, {})).length, 1);
  await control.query(`
    CREATE TABLE student_enrollment_periods (id BIGINT UNSIGNED PRIMARY KEY, student_id BIGINT UNSIGNED, curriculum_id BIGINT UNSIGNED, course_id BIGINT UNSIGNED, semester_id BIGINT UNSIGNED, academic_year_id BIGINT UNSIGNED, section_id BIGINT UNSIGNED, batch_id BIGINT UNSIGNED, closed_at DATETIME NULL);
    CREATE TABLE curriculum_versions (id BIGINT UNSIGNED PRIMARY KEY, published_at DATETIME NULL);
    CREATE TABLE curriculum_version_subjects (curriculum_id BIGINT UNSIGNED, mapping_id BIGINT UNSIGNED, classification VARCHAR(20));
    CREATE TABLE student_elective_selections (enrollment_id BIGINT UNSIGNED, mapping_id BIGINT UNSIGNED);
    CREATE TABLE parent_student_relationships (parent_identity_id BIGINT UNSIGNED, student_identity_id BIGINT UNSIGNED, verified_at DATETIME NULL);
    INSERT INTO student_enrollment_periods VALUES (1,1,10,1,1,1,1,NULL,NULL);
    INSERT INTO curriculum_versions VALUES (10,UTC_TIMESTAMP());
    INSERT INTO curriculum_version_subjects VALUES (10,1,'elective');
    INSERT INTO parent_student_relationships VALUES (6,2,NULL);
  `);
  assert.equal((await model.list({ role: 'student', id: 2 }, {})).length, 0);
  assert.equal((await model.list({ role: 'parent', id: 5 }, {})).length, 0);
  await control.query("UPDATE parent_student_relationships SET verified_at=UTC_TIMESTAMP(); INSERT INTO student_elective_selections VALUES (1,1)");
  assert.equal((await model.list({ role: 'student', id: 2 }, {})).length, 1);
  assert.equal((await model.list({ role: 'parent', id: 5 }, {})).length, 1);
  await control.query("UPDATE student_elective_selections SET mapping_id=99; UPDATE curriculum_version_subjects SET classification='core'");
  assert.equal((await model.list({ role: 'student', id: 2 }, {})).length, 1);
  await control.query('UPDATE parent_student_relationships SET verified_at=NULL');
  assert.equal((await model.list({ role: 'parent', id: 5 }, {})).length, 0);
  await control.query("INSERT INTO subjects VALUES (2,'Unmapped','U',1,'active'); INSERT INTO course_subjects VALUES (2,1,1,2,'active'); INSERT INTO subject_allocations VALUES (5,2,2,1,NULL,'active')");
  const unmapped = await model.change(null, { ...slot, allocation_id: 5, room: 'B' }, null, admin);
  await assert.rejects(model.change(unmapped, {}, 'publish', admin), /published curriculum/);
  for (const candidate of [
    { allocation_id: 2, room: 'B' },
    { allocation_id: 3, room: 'A' },
    { allocation_id: 4, room: 'B' }
  ]) {
    const id = await model.change(null, { ...slot, ...candidate }, null, admin);
    await assert.rejects(model.change(id, {}, 'publish', admin), { status: 409 });
  }
  await assert.rejects(periods.replace(1, [{ weekday: 1, start_time: '09:00', end_time: '10:00', is_break: true }]), { status: 409 });
  assert.equal((await periods.list(1))[0].is_break, 0);
  const attendanceInput = { allocation_id: 1, timetable_entry_id: published, session_date: '2030-01-07', records: [{ student_id: 1, status: 'present' }] };
  const competing = await Promise.allSettled([attendance.save(null, admin, attendanceInput), model.change(published, {}, 'archive')]);
  assert.equal(competing.filter(result => result.status === 'fulfilled').length, 1);
  if (competing[1].status === 'fulfilled') {
    await model.change(published, {}, 'restore');
    await attendance.save(null, admin, attendanceInput);
  }
  await assert.rejects(model.change(published, {}, 'archive'), { status: 409 });
  const [[audit]] = await pool.execute("SELECT COUNT(*) total FROM activity_log WHERE module='timetable'");
  assert.equal(audit.total, 8);

  process.env.JWT_SECRET = 'isolated-timetable-test-secret-at-least-32-bytes';
  const jwt = require('jsonwebtoken');
  const adminSession = 'a'.repeat(64), studentSession = 'b'.repeat(64);
  await pool.execute('INSERT INTO auth_sessions (id,user_id,expires_at) VALUES (?,4,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 5 MINUTE)), (?,2,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 5 MINUTE))', [adminSession, studentSession]);
  const cookie = (role, id, session) => 'eduerp_session=' + jwt.sign({ role, jti: session }, process.env.JWT_SECRET, { subject: String(id), expiresIn: '5m' });
  const adminCookie = cookie('admin', 4, adminSession), studentCookie = cookie('student', 2, studentSession);
  const app = require('express')();
  app.use(require('express').json());
  app.use('/timetable', require('../routes/timetable.routes'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/timetable/periods/1`;
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(url, { headers: { cookie: studentCookie } })).status, 403);
  const invalid = await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: adminCookie }, body: JSON.stringify({ periods: [{ weekday: 1, start_time: '10:00', end_time: '09:00', is_break: false }] }) });
  assert.equal(invalid.status, 400);
  const conflict = await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: adminCookie }, body: JSON.stringify({ periods: [{ weekday: 1, start_time: '09:00', end_time: '10:00', is_break: true }] }) });
  assert.equal(conflict.status, 409);
  const [[before]] = await pool.execute('SELECT COUNT(*) total FROM timetable_entries');
  await pool.query("CREATE TRIGGER reject_timetable_audit BEFORE INSERT ON activity_log FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='audit unavailable'");
  await assert.rejects(model.change(null, slot, null, admin), /audit unavailable/);
  const [[after]] = await pool.execute('SELECT COUNT(*) total FROM timetable_entries');
  assert.equal(after.total, before.total);
});
