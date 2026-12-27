const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, realpathSync } = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const mysql = require('mysql2/promise');
const jwt = require('jsonwebtoken');

const port = Number(process.env.EDUERP_ISOLATED_MYSQL_PORT);
const directory = process.env.EDUERP_ISOLATED_MYSQL_DIR;

test('independent MySQL instance preserves curricula and progression history', { skip: !port || !directory }, async t => {
  assert.notEqual(port, 3306);
  const control = await mysql.createConnection({ host: '127.0.0.1', port, user: 'root', multipleStatements: true });
  t.after(() => control.end());
  const [[instance]] = await control.query('SELECT @@datadir AS folder, @@port AS port');
  assert.equal(realpathSync(instance.folder), realpathSync(directory));
  assert.match(instance.folder, /eduerp-academic-mysql-/);
  assert.equal(instance.port, port);
  const schema = 'academic_fixture_' + randomUUID().replaceAll('-', '');
  await control.query('CREATE DATABASE ' + schema);
  await control.query('USE ' + schema);

  const configPath = require.resolve('../config/db');
  const baseline = require(configPath);
  const names = ['roles','institutional_identities','users','auth_sessions','departments','courses','academic_years','faculty',
    'designations','semesters','sections','batches','students','subjects','course_subjects','subject_allocations',
    'examinations','examination_schedules','examination_results','examination_marks','activity_log'];
  await control.query('SET FOREIGN_KEY_CHECKS=0');
  try {
    for (const name of names) {
      // Copy baseline DDL only. All writes below use the independently verified instance.
      const [[table]] = await baseline.query('SHOW CREATE TABLE ' + name);
      await control.query(table['Create Table'].replace(/ AUTO_INCREMENT=\d+/g, ''));
    }
  } finally { await baseline.end(); }
  await control.query('SET FOREIGN_KEY_CHECKS=1');

  for (const file of ['095_curriculum_management.sql', '096_academic_progression.sql']) {
    await control.query(readFileSync(join(__dirname, '../../database/migrations', file), 'utf8'));
  }

  const db = mysql.createPool({ host: '127.0.0.1', port, user: 'root', database: schema });
  t.after(() => db.end());
  require.cache[configPath].exports = db;
  await control.query(`
    INSERT INTO roles (id,name) VALUES (1,'admin'),(2,'student');
    INSERT INTO institutional_identities (id,role_id,full_name,status,institutional_id)
      VALUES (1,1,'Fixture Admin','active','ADMIN-TEST'),(2,2,'First Fixture Student','active','TEST-1'),(3,2,'Second Fixture Student','active','TEST-2');
    INSERT INTO users (id,identity_id,password_hash,activated_at,status)
      VALUES (1,1,'fixture-only-non-login',UTC_TIMESTAMP(),'active'),(2,2,'fixture-only-non-login',UTC_TIMESTAMP(),'active');
    INSERT INTO departments (id,code,name) VALUES (1,'QA','Fixture Department');
    INSERT INTO courses (id,code,name,department_id,degree_type,duration_years,total_semesters)
      VALUES (1,'QA','Fixture Program',1,'master',2,2);
    INSERT INTO academic_years (id,name,start_date,end_date)
      VALUES (1,'2030','2030-01-01','2030-12-31'),(2,'2031','2031-01-01','2031-12-31');
    INSERT INTO semesters (id,course_id,name,semester_number,start_date,end_date)
      VALUES (1,1,'Semester 1',1,'2030-01-01','2030-12-31'),(2,1,'Semester 2',2,'2031-01-01','2031-12-31');
    INSERT INTO sections (id,name,course_id,academic_year_id,semester_id)
      VALUES (1,'A',1,1,1),(2,'B',1,2,2),(3,'C',1,1,1);
    INSERT INTO batches (id,name,section_id) VALUES (1,'Lab',2);
    INSERT INTO students (id,identity_id,student_id,department_id,course_id,academic_year_id,semester_id,section_id,admission_date,enrollment_status,status)
      VALUES (1,2,'TEST-1',1,1,1,1,1,'2030-01-01','enrolled','active'),(2,3,'TEST-2',1,1,1,1,1,'2030-01-01','enrolled','active');
    INSERT INTO subjects (id,code,name,department_id,credits,subject_type)
      VALUES (1,'A','Foundations',1,3,'theory'),(2,'B','Advanced',1,3,'theory_practical'),(3,'C','Lab Elective',1,2,'practical');
    INSERT INTO course_subjects (id,course_id,semester_id,subject_id,is_elective)
      VALUES (1,1,1,1,0),(2,1,2,2,0),(3,1,2,3,1);
  `);

  const secret = 'fixture-only-academic-expansion-integration-key';
  process.env.JWT_SECRET = secret;
  const jti = 'a'.repeat(64);
  const studentJti = 'b'.repeat(64);
  await db.execute('INSERT INTO auth_sessions (id,user_id,expires_at) VALUES (?,1,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 MINUTE)), (?,2,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 MINUTE))', [jti, studentJti]);
  const token = (role, sub, identifier) => jwt.sign({ role, jti: identifier }, secret, { subject: sub, expiresIn: '5m' });
  const app = require('../app');
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  async function call(path, status, method = 'GET', body, role = 'admin') {
    const headers = { 'Content-Type': 'application/json' };
    if (role === 'admin') headers.cookie = 'eduerp_session=' + token('admin', '1', jti);
    if (role === 'student') headers.cookie = 'eduerp_session=' + token('student', '2', studentJti);
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api' + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(result));
    return result;
  }

  for (const route of ['/curricula','/academic-progression']) {
    await call(route, 401, 'GET', undefined, 'anonymous');
    await call(route, 403, 'GET', undefined, 'student');
  }
  const curriculum = {
    course_id: 1, academic_year_id: 1, required_credits: 8, title: 'Fixture curriculum',
    groups: [{ code: 'LABS', title: 'Semester 2 lab', semester_id: 2, min_choices: 1, max_choices: 1 }],
    subjects: [{ mapping_id: 1, syllabus: [{ title: 'Academic foundations', hours: 12, description: '' }] },
      { mapping_id: 2, syllabus: [] }, { mapping_id: 3, group_code: 'LABS', syllabus: [] }],
    prerequisites: [{ mapping_id: 2, prerequisite_mapping_id: 1 }],
  };
  await call('/curricula', 400, 'POST', {});
  const draft = (await call('/curricula', 201, 'POST', curriculum)).data;
  assert.deepEqual((await call('/curricula/' + draft.id + '/validation', 200)).data.issues, []);
  await call('/curricula/' + draft.id + '/publish', 200, 'POST', { revision: draft.revision });
  await call('/curricula/' + draft.id, 409, 'PUT', { ...curriculum, revision: 2 });
  const subjects = require('./subject.model');
  await assert.rejects(() => subjects.updateMapping(1, 1, { is_elective: true }), { status: 409 });
  await control.query('UPDATE subjects SET credits=4 WHERE id=1');
  await control.query('UPDATE semesters SET semester_number=3 WHERE id=1');
  const persisted = (await call('/curricula/' + draft.id, 200)).data;
  assert.equal(Number(persisted.subjects[0].credits), 3);

  const prefix = '/academic-progression';
  const progression = (await call(prefix, 200)).data;
  assert.equal(progression.length, 2);
  assert.equal(progression[0].eligibility.eligible, false);
  const bindBody = { curriculum_id: draft.id, operation_key: randomUUID() };
  await call(prefix + '/students/1/bind', 200, 'POST', bindBody);
  assert.equal((await call(prefix + '/students/1/bind', 200, 'POST', bindBody)).data.repeated, true);
  await call(prefix + '/students/2/bind', 200, 'POST', { curriculum_id: draft.id, operation_key: randomUUID() });
  await call('/curricula/' + draft.id + '/archive', 200, 'POST', { revision: 2 });
  await call('/curricula/' + draft.id + '/restore', 403, 'POST', { revision: 3 }, 'student');
  await call('/curricula/' + draft.id + '/restore', 409, 'POST', { revision: 2 });
  await control.query("UPDATE course_subjects SET status='inactive' WHERE id=1");
  await call('/curricula/' + draft.id + '/restore', 422, 'POST', { revision: 3 });
  assert.equal((await call('/curricula/' + draft.id, 200)).data.status, 'archived');
  await control.query("UPDATE course_subjects SET status='active' WHERE id=1");
  await call('/curricula/' + draft.id + '/restore', 200, 'POST', { revision: 3 });
  const restored = (await call('/curricula/' + draft.id, 200)).data;
  assert.equal(restored.status, 'published');
  assert.equal(Number(restored.subjects[0].credits), 3);
  assert.deepEqual(restored.prerequisites, persisted.prerequisites);
  assert.deepEqual(restored.groups.map(group => group.code), persisted.groups.map(group => group.code));
  const [[bound]] = await db.query('SELECT COUNT(*) AS total FROM student_enrollment_periods WHERE curriculum_id=?', [draft.id]);
  assert.equal(bound.total, 2);
  await call('/curricula/' + draft.id + '/archive', 200, 'POST', { revision: 4 });
  await control.query('UPDATE semesters SET semester_number=1 WHERE id=1');
  const other = (await call('/curricula', 201, 'POST', { ...curriculum, title: 'Another version' })).data;
  await call('/curricula/' + other.id + '/archive', 200, 'POST', { revision: other.revision });
  await call('/curricula/' + other.id + '/restore', 200, 'POST', { revision: other.revision + 1 });
  assert.equal((await call('/curricula/' + other.id, 200)).data.status, 'draft');
  await call('/curricula/' + other.id + '/publish', 200, 'POST', { revision: other.revision + 2 });
  await call('/curricula/' + draft.id + '/restore', 409, 'POST', { revision: 5 });
  await call('/curricula/' + other.id + '/archive', 200, 'POST', { revision: other.revision + 3 });
  await control.query('UPDATE semesters SET semester_number=3 WHERE id=1');
  const [[restoreAudit]] = await db.execute("SELECT COUNT(*) AS total FROM activity_log WHERE module='curriculum-management' AND action='restored' AND entity_id=?", [draft.id]);
  assert.equal(restoreAudit.total, 1);
  // Current contract (student.model.update): a section move inside the same cohort is allowed for an enrolled student and the
  // open enrollment period follows it; program, year and semester moves still need the enrollment workflow (409).
  const Student = require('./student.model');
  const [[beforeMove]] = await db.query('SELECT section_id FROM students WHERE id=1');
  await Student.update(1, { section_id: 3 });
  const [[movedPeriod]] = await db.query('SELECT section_id FROM student_enrollment_periods WHERE open_student_id=1');
  assert.equal(Number(movedPeriod.section_id), 3, 'the open enrollment period follows the section move');
  await assert.rejects(() => Student.update(1, { semester_id: 99 }), { status: 409 });
  await Student.update(1, { section_id: beforeMove.section_id });

  const policy = {
    course_id: 1, title: 'Fixture institutional rules', qualifying_exam_type: 'end_semester',
    result_resolution: 'latest', supplementary_mode: 'allow_passing', max_promotion_backlogs: 0,
    max_graduation_backlogs: 0, rollover_after_semesters: [1],
  };
  const draftPolicy = (await call(prefix + '/policies', 201, 'POST', policy)).data;
  await call(prefix + '/policies/' + draftPolicy.id + '/publish', 200, 'POST', {});
  let first = (await call(prefix + '/students/1', 200)).data;
  const second = (await call(prefix + '/students/2', 200)).data;
  assert.match(first.eligibility.reasons.join(' '), /published marks/i);

  await control.query(`
    INSERT INTO examinations (id,title,code,academic_year_id,course_id,semester_id,exam_type,status)
      VALUES (1,'Primary','P1',1,1,1,'end_semester','published'),
        (2,'Supplementary','S1',1,1,1,'supplementary','published'),(3,'Final','P2',2,1,2,'end_semester','published');
    INSERT INTO examination_schedules (id,examination_id,course_subject_id,exam_date,start_time,end_time,max_marks,passing_marks)
      VALUES (1,1,1,'2030-11-01','10:00','11:00',100,55),(2,2,1,'2030-12-01','10:00','11:00',100,55),
        (3,3,2,'2031-11-01','10:00','11:00',100,55),(4,3,3,'2031-11-02','10:00','11:00',100,55);
    INSERT INTO examination_results (id,examination_id,student_id,status,published_at)
      VALUES (1,1,1,'published','2030-11-02'),(2,2,1,'published','2030-12-02'),(3,3,1,'draft',NULL);
    INSERT INTO examination_marks (result_id,schedule_id,marks_obtained)
      VALUES (1,1,50),(2,2,65),(3,3,70),(3,4,70);
  `);

  const target = { action: 'promote', section_id: 2, batch_id: 1 };
  const entry = (student, id) => ({ student_id: id, source_period_id: student.eligibility.source_period_id, policy_id: draftPolicy.id });
  const individual = { ...target, entries: [entry(first, 1)] };
  const mixed = { ...target, entries: [entry(first, 1), entry(second, 2)] };
  assert.deepEqual((await call(prefix + '/preview', 200, 'POST', mixed)).data.map(row => row.eligible), [true, false]);
  await call(prefix + '/commit', 422, 'POST', { ...mixed, operation_key: randomUUID() });
  assert.equal((await call(prefix + '/students/1', 200)).data.semester_id, 1);
  const commit = { ...individual, operation_key: randomUUID() };
  const concurrent = await Promise.all([
    call(prefix + '/commit', 200, 'POST', commit),
    call(prefix + '/commit', 200, 'POST', commit),
  ]);
  assert.deepEqual(concurrent.map(result => result.data[0].repeated).sort(), [false,true]);
  await call(prefix + '/commit', 409, 'POST', { ...commit, operation_key: randomUUID() });
  first = (await call(prefix + '/students/1', 200)).data;
  assert.equal(first.semester_id, 2);
  assert.equal(first.academic_year_id, 2);
  assert.equal(first.periods.length, 2);
  assert.ok(first.periods[1].closed_at);
  assert.equal(first.periods[1].section_id, 1);
  assert.equal(first.periods[0].curriculum_id, draft.id);
  assert.equal(first.supplementarySchedule.length, 1);
  await call(prefix + '/students/1/electives', 200, 'PUT', {
    source_period_id: first.eligibility.source_period_id, mapping_ids: [3], operation_key: randomUUID(),
  });
  const graduation = { action: 'graduate', section_id: null, batch_id: null, entries: [entry(first, 1)], operation_key: randomUUID() };
  await call(prefix + '/commit', 422, 'POST', graduation);
  await control.query("UPDATE examination_results SET status='published', published_at='2031-11-03' WHERE id=3");
  await call(prefix + '/commit', 200, 'POST', graduation);
  const graduate = (await call(prefix + '/students/1', 200)).data;
  assert.equal(graduate.enrollment_status, 'graduated');
  assert.equal(graduate.eligibility.earned_credits, 8);
  assert.equal((await call(prefix + '/commit', 200, 'POST', graduation)).data[0].repeated, true);
  const [[marks]] = await db.query('SELECT COUNT(*) AS count FROM examination_marks');
  assert.equal(marks.count, 4);
  const [[log]] = await db.query("SELECT COUNT(*) AS count FROM activity_log WHERE module IN ('curriculum-management','academic-progression')");
  assert.ok(log.count >= 7);
});
