const { test } = require('node:test');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const { readFileSync, realpathSync } = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');

const port = Number(process.env.EDUERP_TIMETABLE_TEST_PORT);
const directory = process.env.EDUERP_TIMETABLE_TEST_DIR;
test('real schema supports timetable publication and linked attendance', { skip: !port || !directory }, async t => {
  const control = await mysql.createConnection({ host: '127.0.0.1', port, user: 'root', multipleStatements: true });
  t.after(() => control.end());
  const [[instance]] = await control.query('SELECT @@datadir folder, @@port port');
  assert.equal(realpathSync(instance.folder), realpathSync(directory));
  assert.match(instance.folder, /eduerp-timetable-mysql-/);
  assert.notEqual(instance.port, 3306);
  const schema = 'timetable_schema_' + randomUUID().replaceAll('-', '');
  await control.query('CREATE DATABASE ' + schema);
  await control.query('USE ' + schema);

  // Table structures are copied from EDUERP_TIMETABLE_SCHEMA_SOURCE, a database on THIS disposable server (for example a
  // restored backup or the QA seed copy). The application database from .env is never opened by this test.
  const source = String(process.env.EDUERP_TIMETABLE_SCHEMA_SOURCE || '').trim();
  if (!/^[A-Za-z0-9_]{1,64}$/.test(source)) return t.skip('Set EDUERP_TIMETABLE_SCHEMA_SOURCE to a database on the disposable server that holds the application schema.');
  const configPath = require.resolve('../config/db');
  const tables = ['roles', 'institutional_identities', 'users', 'auth_sessions', 'departments', 'designations',
    'courses', 'academic_years', 'faculty', 'semesters', 'sections', 'batches', 'students', 'subjects',
    'course_subjects', 'subject_allocations', 'attendance_sessions', 'attendance_records', 'timetable_entries',
    'activity_log', 'curriculum_versions', 'curriculum_elective_groups', 'curriculum_version_subjects',
    'student_enrollment_periods', 'student_elective_selections'];
  await control.query('SET FOREIGN_KEY_CHECKS=0');
  // A migrated source references timetable_periods (migration 107) from timetable_entries, so copy it too when present.
  const [[hasPeriods]] = await control.query("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=? AND table_name='timetable_periods'", [source]);
  if (Number(hasPeriods.n)) tables.splice(tables.indexOf('timetable_entries'), 0, 'timetable_periods');
  for (const table of tables) {
    const [[definition]] = await control.query('SHOW CREATE TABLE `' + source + '`.`' + table + '`');
    await control.query(definition['Create Table'].replace(/ AUTO_INCREMENT=\d+/g, ''));
  }
  await control.query('SET FOREIGN_KEY_CHECKS=1');
  await control.query(`
    INSERT INTO roles (id,name) VALUES (1,'admin'),(2,'student'),(3,'faculty');
    INSERT INTO institutional_identities (id,role_id,full_name,status) VALUES (1,1,'Admin','active'),(2,2,'Student','active'),(3,3,'Teacher','active');
    INSERT INTO users (id,identity_id,password_hash,activated_at,status) VALUES (1,1,'fixture',NOW(),'active'),(2,2,'fixture',NOW(),'active'),(3,3,'fixture',NOW(),'active');
    INSERT INTO departments (id,code,name) VALUES (1,'TEST','Test department');
    INSERT INTO courses (id,code,name,department_id,degree_type,duration_years,total_semesters) VALUES (1,'TEST','Test program',1,'master',2,2);
    INSERT INTO academic_years (id,name,start_date,end_date) VALUES (1,'2030','2030-01-01','2030-12-31');
    INSERT INTO semesters (id,course_id,name,semester_number,start_date,end_date) VALUES (1,1,'Semester 1',1,'2030-01-01','2030-12-31');
    INSERT INTO sections (id,name,course_id,academic_year_id,semester_id) VALUES (1,'A',1,1,1);
    INSERT INTO faculty (id,identity_id,faculty_code,department_id,designation,qualification,joining_date) VALUES (1,3,'F1',1,'Professor','Masters','2029-01-01');
    INSERT INTO students (id,identity_id,student_id,department_id,course_id,academic_year_id,semester_id,section_id,admission_date) VALUES (1,2,'S1',1,1,1,1,1,'2030-01-01');
    INSERT INTO subjects (id,code,name,department_id,credits,subject_type) VALUES (1,'S','Subject',1,3,'theory');
    INSERT INTO course_subjects (id,course_id,semester_id,subject_id,is_elective) VALUES (1,1,1,1,0);
    INSERT INTO subject_allocations (id,faculty_id,course_subject_id,section_id) VALUES (1,1,1,1);
    INSERT INTO timetable_entries (id,allocation_id,weekday,start_time,end_time,room,session_type,effective_from,effective_to) VALUES (50,1,3,'08:00','09:00','Old room','theory','2030-11-01','2030-12-01');
    INSERT INTO curriculum_versions (id,course_id,academic_year_id,version_number,title,required_credits,program_semester_count,status,created_by,published_by,published_at) VALUES (1,1,1,1,'Curriculum',3,2,'published',1,1,NOW());
    INSERT INTO curriculum_version_subjects (curriculum_id,mapping_id,classification,credits,subject_type,subject_code,subject_name,semester_name,semester_number,syllabus) VALUES (1,1,'core',3,'theory','S','Subject','Semester 1',1,JSON_ARRAY());
    INSERT INTO student_enrollment_periods (id,student_id,curriculum_id,course_id,academic_year_id,semester_id,section_id,opened_by) VALUES (1,1,1,1,1,1,1,1);
  `);
  // A source copied from a current database already carries migrations 106-108 (they are not re-runnable); an older
  // source does not, and then they are applied here. Either way the legacy row must end up published.
  const [[migrated]] = await control.query("SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='timetable_entries' AND column_name='publication_status'");
  if (!Number(migrated.n)) {
    for (const migration of ['106_timetable_publication.sql', '107_timetable_periods.sql', '108_attendance_timetable_link.sql']) {
      await control.query(readFileSync(join(__dirname, '../../database/migrations', migration), 'utf8').replace(/^\uFEFF/, ''));
    }
  }
  const [[legacy]] = await control.query('SELECT publication_status FROM timetable_entries WHERE id=50');
  assert.equal(legacy.publication_status, 'published');

  const pool = mysql.createPool({ host: '127.0.0.1', port, user: 'root', database: schema, connectionLimit: 5 });
  t.after(() => pool.end());
  require.cache[configPath] = { id: configPath, filename: configPath, loaded: true, exports: pool };
  const timetable = require('./timetable.model');
  const attendance = require('./attendance.model');
  // The fixture lives in 2030. Faculty may not mark attendance for a future date (attendance.model), so "today" is pinned
  // to the end of the fixture year instead of moving the fixture dates every year.
  t.mock.method(require('./attendanceRules'), 'today', () => '2030-12-31');
  const admin = { id: 1, name: 'Admin', role: 'admin' };
  const faculty = { id: 3, name: 'Teacher', role: 'faculty' };
  const input = { allocation_id: 1, weekday: 1, start_time: '09:00', end_time: '10:00', room: 'A', session_type: 'theory', effective_from: '2030-01-01', effective_to: '2030-12-31', publication_status: 'draft' };
  const entry = await timetable.change(null, input, null, admin);
  await timetable.change(entry, {}, 'publish', admin);
  assert.equal((await timetable.list({ id: 2, role: 'student' }, { week_start: '2030-01-07', week_end: '2030-01-13' })).length, 1);
  await attendance.save(null, faculty, { allocation_id: 1, timetable_entry_id: entry, session_date: '2030-01-07', records: [{ student_id: 1, status: 'present' }] });
  await attendance.save(null, faculty, { allocation_id: 1, session_date: '2030-01-14', records: [{ student_id: 1, status: 'present' }] });
  await assert.rejects(timetable.change(entry, {}, 'archive', admin), { status: 409 });
  await assert.rejects(timetable.change(entry, { ...input, publication_status: 'published', effective_from: '2030-01-08' }, null, admin), { status: 409 });
  const [[linked]] = await pool.execute("SELECT timetable_entry_id FROM attendance_sessions WHERE allocation_id=1 AND session_date='2030-01-07'");
  assert.equal(linked.timetable_entry_id, entry);

  process.env.JWT_SECRET = 'isolated-timetable-api-secret-at-least-32-bytes';
  const jwt = require('jsonwebtoken');
  const sessions = ['a', 'b', 'c'].map(character => character.repeat(64));
  await pool.execute('INSERT INTO auth_sessions (id,user_id,expires_at) VALUES (?,1,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 5 MINUTE)), (?,2,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 5 MINUTE)), (?,3,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 5 MINUTE))', sessions);
  const cookie = (role, user, session) => 'eduerp_session=' + jwt.sign({ role, jti: session }, process.env.JWT_SECRET, { subject: String(user), expiresIn: '5m' });
  const cookies = { admin: cookie('admin', 1, sessions[0]), student: cookie('student', 2, sessions[1]), faculty: cookie('faculty', 3, sessions[2]) };
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/timetable', require('../routes/timetable.routes'));
  app.use('/attendance', require('../routes/attendance.routes'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  async function call(path, role, method = 'GET', body) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { cookie: cookies[role], 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  const nextSlot = { ...input, weekday: 2, room: 'B' };
  assert.equal((await call('/timetable', 'faculty', 'POST', nextSlot)).status, 403);
  const draft = await call('/timetable', 'admin', 'POST', nextSlot);
  assert.equal(draft.status, 201);
  const draftId = draft.body.data.id;
  const before = await call('/timetable?week_start=2030-01-08&week_end=2030-01-08', 'student');
  assert.equal(before.body.data.some(item => item.id === draftId), false);
  assert.equal((await call(`/timetable/${draftId}/publish`, 'admin', 'POST', {})).status, 200);
  const visible = await call('/timetable?week_start=2030-01-08&week_end=2030-01-08', 'student');
  assert.equal(visible.body.data.some(item => item.id === draftId), true);
  const marked = await call('/attendance/sessions', 'faculty', 'POST', { allocation_id: 1, timetable_entry_id: draftId, session_date: '2030-01-08', records: [{ student_id: 1, status: 'present' }] });
  assert.equal(marked.status, 201, JSON.stringify(marked.body));
  assert.equal((await call(`/timetable/${draftId}/archive`, 'admin', 'POST', {})).status, 409);
  const revision = await call(`/timetable/${draftId}`, 'admin', 'PATCH', { ...nextSlot, publication_status: 'published', start_time: '10:00', end_time: '11:00', effective_from: '2030-01-15' });
  assert.equal(revision.status, 200, JSON.stringify(revision.body));
  assert.notEqual(revision.body.data.id, draftId);
  const [[historic]] = await pool.execute("SELECT DATE_FORMAT(effective_to,'%Y-%m-%d') effective_to FROM timetable_entries WHERE id=?", [draftId]);
  assert.equal(historic.effective_to, '2030-01-14');
  const later = await call('/timetable?week_start=2030-01-22&week_end=2030-01-22', 'student');
  assert.equal(later.body.data.some(item => item.id === revision.body.data.id && item.start_time === '10:00'), true);
  assert.equal((await call('/timetable/50/archive', 'admin', 'POST', {})).status, 200);
  const archivedEdit = await call('/timetable/50', 'admin', 'PATCH', { ...input, publication_status: 'published', weekday: 3, start_time: '08:00', end_time: '09:00', effective_from: '2030-11-15', effective_to: '2030-12-01' });
  assert.equal(archivedEdit.status, 409);
  const [[archived]] = await pool.execute('SELECT status FROM timetable_entries WHERE id=50');
  assert.equal(archived.status, 'inactive');
  assert.equal((await call('/timetable/50/restore', 'admin', 'POST', {})).status, 200);
});
