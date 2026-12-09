const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { realpathSync } = require('node:fs');
const mysql = require('mysql2/promise');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const port = Number(process.env.EDUERP_ISOLATED_MYSQL_PORT);
const directory = process.env.EDUERP_ISOLATED_MYSQL_DIR;
const schema = process.env.EDUERP_STUDENT_OPERATIONS_FIXTURE;

test('parent access and department and faculty dependencies use isolated MySQL', {
  skip: !port || !directory || !schema,
}, async t => {
  assert.notEqual(port,3306);
  assert.match(schema,/^academic_fixture_[a-f0-9]{32}$/);
  const pool = mysql.createPool({ host:'127.0.0.1',port,user:'root',database:schema });
  t.after(() => pool.end());
  const [[instance]] = await pool.query('SELECT @@datadir AS directory,@@port AS port,DATABASE() AS name');
  assert.equal(realpathSync(instance.directory),realpathSync(directory));
  assert.match(instance.directory,/eduerp-academic-mysql-/);
  assert.equal(instance.port,port);
  assert.equal(instance.name,schema);
  const [[notificationTables]]=await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('notification_events','notification_recipients')");
  assert.ok([0,2].includes(Number(notificationTables.n)));
  if(Number(notificationTables.n)===0) {
    const sql=readFileSync(path.join(__dirname,'../../database/migrations/104_notifications.sql'),'utf8');
    for(const statement of sql.split(';').map(value=>value.trim()).filter(Boolean)) await pool.query(statement);
  }
  const [[attendanceTables]]=await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('attendance_sessions','attendance_records')");
  assert.ok([0,2].includes(Number(attendanceTables.n)));
  if(Number(attendanceTables.n)===0) {
    const sql=readFileSync(path.join(__dirname,'../../database/migrations/080_allocation_attendance.sql'),'utf8');
    const attendance=sql.slice(sql.indexOf('CREATE TABLE attendance_sessions'));
    for(const statement of attendance.split(';').map(value=>value.trim()).filter(Boolean)) await pool.query(statement);
  }
  require.cache[require.resolve('../config/db')] = { exports:pool };
  const Parent = require('./parent.model');
  const Faculty = require('./faculty.model');
  const Department = require('./department.model');
  const suffix = randomBytes(5).toString('hex');

  const parent = await Parent.create({ full_name:'Test parent',email:suffix + '@example.test',student_identity_ids:[2] });
  const profile = await Parent.getById(parent.insertId);
  assert.equal(profile.linked_student_list.length,1);
  await assert.rejects(() => Parent.create({ full_name:'Duplicate',email:suffix + '@example.test' }),{ code:'ER_DUP_ENTRY' });
  const [user] = await pool.execute("INSERT INTO users (identity_id,password_hash,activated_at,status) VALUES (?,'test-hash',UTC_TIMESTAMP(),'active')",[profile.identity_id]);
  const linked = await Parent.linkStudent(parent.insertId,3);
  assert.equal(linked.affectedRows,1);
  const [[linkEvents]]=await pool.execute("SELECT COUNT(*) AS total FROM notification_events e JOIN notification_recipients r ON r.notification_id=e.id WHERE r.identity_id=? AND e.title='Student link verified'",[profile.identity_id]);
  assert.equal(linkEvents.total,2);
  assert.deepEqual((await Parent.children(user.insertId)).map(child => child.id).sort(),[1,2]);
  assert.equal((await Parent.linkStudent(parent.insertId,3)).affectedRows,0);
  const [[duplicateEvents]]=await pool.execute("SELECT COUNT(*) AS total FROM notification_events e JOIN notification_recipients r ON r.notification_id=e.id WHERE r.identity_id=? AND e.title='Student link verified'",[profile.identity_id]);
  assert.equal(duplicateEvents.total,2);
  assert.equal(await Parent.unlinkStudent(parent.insertId,3),1);
  const links=await Promise.all([Parent.linkStudent(parent.insertId,3),Parent.linkStudent(parent.insertId,3)]);
  assert.equal(links.reduce((sum,item)=>sum+item.affectedRows,0),1);
  const [[unlinkEvents]]=await pool.execute("SELECT COUNT(*) AS total FROM notification_events e JOIN notification_recipients r ON r.notification_id=e.id WHERE r.identity_id=? AND e.title='Student link removed'",[profile.identity_id]);
  assert.equal(unlinkEvents.total,1);
  const session = randomBytes(32).toString('hex');
  await pool.execute("INSERT INTO auth_sessions (id,user_id,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 HOUR))",[session,user.insertId]);
  assert.equal(await Parent.archive(parent.insertId),1);
  const [[blocked]] = await pool.execute(`SELECT p.status,i.status AS identity_status,s.revoked_at
    FROM parents p JOIN institutional_identities i ON i.id=p.identity_id JOIN auth_sessions s ON s.id=? WHERE p.id=?`,[session,parent.insertId]);
  assert.equal(blocked.status,'inactive');
  assert.equal(blocked.identity_status,'inactive');
  assert.ok(blocked.revoked_at);
  assert.deepEqual(await Parent.children(user.insertId),[]);
  assert.equal(await Parent.restore(parent.insertId),1);
  assert.equal((await Parent.children(user.insertId)).length,2);
  assert.ok((await pool.execute('SELECT revoked_at FROM auth_sessions WHERE id=?',[session]))[0][0].revoked_at);

  const [designation] = await pool.execute('INSERT INTO designations (code,name) VALUES (?,?)',['TEST'+suffix,'Test '+suffix]);
  const faculty = await Faculty.save(null,{ full_name:'Test faculty',email:suffix+'-faculty@example.test',
    department_id:1,designation_id:designation.insertId,qualification:'Test',joining_date:'2025-01-01' });
  const department = await Department.create({ code:'D'+suffix,name:'Department '+suffix });
  await assert.rejects(() => Department.create({ code:'X'+suffix,name:'Department '+suffix }),{ status:409 });
  const concurrent = await Promise.allSettled([
    Department.create({ code:'P'+suffix,name:'Concurrent '+suffix }),
    Department.create({ code:'Q'+suffix,name:'Concurrent '+suffix }),
  ]);
  assert.equal(concurrent.filter(result => result.status === 'fulfilled').length,1);
  assert.equal(concurrent.filter(result => result.status === 'rejected')[0].reason.status,409);
  await Department.update(1,{ hod_faculty_id:faculty });
  await assert.rejects(() => Faculty.save(faculty,{ department_id:department.insertId }),{ status:409 });
  await Department.update(1,{ hod_faculty_id:null });
  await Faculty.save(faculty,{ department_id:department.insertId });
  await Faculty.save(faculty,{ department_id:1 });
  const [[transfers]]=await pool.execute("SELECT COUNT(*) AS total FROM notification_events e JOIN notification_recipients r ON r.notification_id=e.id JOIN faculty f ON f.identity_id=r.identity_id WHERE f.id=? AND e.title='Faculty department updated'",[faculty]);
  assert.equal(transfers.total,2);
  await pool.execute("INSERT INTO subject_allocations (faculty_id,course_subject_id,section_id,status) VALUES (?,1,1,'active')",[faculty]);
  await assert.rejects(() => Faculty.save(faculty,{ department_id:department.insertId }),{ status:409 });
  await assert.rejects(() => Faculty.setStatus(faculty,'inactive'),{ status:409 });
  const [[facultyRecord]] = await pool.execute('SELECT identity_id FROM faculty WHERE id=?',[faculty]);
  const [[onboardingEvents]]=await pool.execute("SELECT COUNT(*) AS total FROM notification_events e JOIN notification_recipients r ON r.notification_id=e.id WHERE r.identity_id=? AND e.event_key=?",[facultyRecord.identity_id,`faculty-onboarded:${faculty}`]);
  assert.equal(onboardingEvents.total,1);
  const [facultyUser] = await pool.execute("INSERT INTO users (identity_id,password_hash,activated_at,status) VALUES (?,'test-hash',UTC_TIMESTAMP(),'active')",[facultyRecord.identity_id]);
  const [[allocation]]=await pool.execute("SELECT id FROM subject_allocations WHERE faculty_id=? AND status='active' LIMIT 1",[faculty]);
  const [attendanceSession]=await pool.execute("INSERT INTO attendance_sessions (allocation_id,session_date,created_by) VALUES (?,'2025-01-01',?)",[allocation.id,facultyUser.insertId]);
  await pool.execute("INSERT INTO attendance_records (session_id,student_id,status) VALUES (?,1,'present'),(?,2,'absent')",[attendanceSession.insertId,attendanceSession.insertId]);
  const FacultyStudents = require('./facultyStudents.model');
  const assigned = await FacultyStudents.list(facultyUser.insertId);
  assert.ok(assigned.some(student => student.id === 1));
  assert.ok(assigned.every(student => student.section === 'A'));
  assert.deepEqual(await FacultyStudents.list(user.insertId),[]);
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const sessionApi = require('../middleware/session');
  async function login(id, role) {
    let cookie;
    assert.equal(await sessionApi.create({ id,role },{ cookie: (name,value) => { cookie = name + '=' + value; } }),true);
    return cookie;
  }
  const facultyCookie = await login(facultyUser.insertId,'faculty');
  const parentCookie = await login(user.insertId,'parent');
  const server = require('../app').listen(0,'127.0.0.1');
  await new Promise((resolve,reject) => { server.once('listening',resolve); server.once('error',reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  async function request(url,cookie) {
    return fetch('http://127.0.0.1:' + server.address().port + '/api' + url,{ headers:{ cookie } });
  }
  assert.equal((await request('/faculty/me/students',facultyCookie)).status,200);
  assert.equal((await request('/faculty/me/students',parentCookie)).status,403);
  assert.equal((await request('/parents/me/children',facultyCookie)).status,403);
  assert.equal((await (await request('/parents/me/children',parentCookie)).json()).data.length,2);
  const firstAttendance=await request('/parents/me/children/1/attendance',parentCookie);
  assert.equal(firstAttendance.status,200);
  const firstSummary=(await firstAttendance.json()).data;
  const secondAttendance=await request('/parents/me/children/2/attendance',parentCookie);
  assert.equal(secondAttendance.status,200);
  const secondSummary=(await secondAttendance.json()).data;
  assert.ok(firstSummary.present>=1);
  assert.ok(secondSummary.absent>=1);
  assert.equal((await request('/parents/me/children/999999/attendance',parentCookie)).status,404);
  assert.equal((await request('/parents/me/children/1/attendance',facultyCookie)).status,403);
  assert.equal((await request('/parents/me/children/1/results',facultyCookie)).status,403);
  assert.equal((await request('/parents/me/children/999999/results',parentCookie)).status,404);
  const [exam] = await pool.execute("INSERT INTO examinations (title,code,academic_year_id,course_id,semester_id,exam_type,status) VALUES (?, ?,1,1,1,'mid_semester','completed')",['Parent results test','PR'+suffix]);
  const [schedule] = await pool.execute("INSERT INTO examination_schedules (examination_id,course_subject_id,exam_date,start_time,end_time,max_marks,passing_marks) VALUES (?,1,'2025-01-01','09:00','10:00',100,40)",[exam.insertId]);
  const [published] = await pool.execute("INSERT INTO examination_results (examination_id,student_id,status,published_at) VALUES (?,1,'published',UTC_TIMESTAMP())",[exam.insertId]);
  const [draft] = await pool.execute("INSERT INTO examination_results (examination_id,student_id,status) VALUES (?,2,'draft')",[exam.insertId]);
  await pool.execute('INSERT INTO examination_marks (result_id,schedule_id,marks_obtained) VALUES (?,?,75),(?,?,65)',[published.insertId,schedule.insertId,draft.insertId,schedule.insertId]);
  const firstResults=await request('/parents/me/children/1/results',parentCookie);
  assert.equal(firstResults.status,200);
  assert.ok((await firstResults.json()).data.some(result=>result.examination==='Parent results test'));
  const secondResults=await request('/parents/me/children/2/results',parentCookie);
  assert.equal(secondResults.status,200);
  assert.ok(!(await secondResults.json()).data.some(result=>result.examination==='Parent results test'));
  await pool.execute('UPDATE parent_student_relationships SET verified_at=NULL WHERE parent_identity_id=? AND student_identity_id=3',[profile.identity_id]);
  assert.equal((await request('/parents/me/children/2/results',parentCookie)).status,404);
  assert.equal((await request('/parents/me/children/2/attendance',parentCookie)).status,404);
  await pool.execute('UPDATE parent_student_relationships SET verified_at=UTC_TIMESTAMP() WHERE parent_identity_id=? AND student_identity_id=3',[profile.identity_id]);
  const facultySession = randomBytes(32).toString('hex');
  await pool.execute('INSERT INTO auth_sessions (id,user_id,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 HOUR))',[facultySession,facultyUser.insertId]);
  await pool.execute("UPDATE subject_allocations SET status='inactive' WHERE faculty_id=?",[faculty]);
  await Faculty.save(faculty,{ employment_status:'on_leave' });
  const [[lifecycleEvents]]=await pool.execute("SELECT COUNT(*) AS total FROM notification_events e JOIN notification_recipients r ON r.notification_id=e.id WHERE r.identity_id=? AND e.title='Faculty employment status updated'",[facultyRecord.identity_id]);
  assert.equal(lifecycleEvents.total,1);
  assert.equal((await request('/faculty/me/students',facultyCookie)).status,401);
  assert.deepEqual(await FacultyStudents.list(facultyUser.insertId),[]);
  assert.ok((await pool.execute('SELECT revoked_at FROM auth_sessions WHERE id=?',[facultySession]))[0][0].revoked_at);
  assert.equal(await sessionApi.create({ id:facultyUser.insertId,role:'faculty' },{ cookie() {} }),false);
  assert.equal(await Department.archive(1),'dependent');
  assert.equal(await Department.archive(department.insertId),'ok');
  await assert.rejects(() => Department.update(department.insertId,{ hod_faculty_id:faculty }),{ status:409 });
  assert.equal(await Department.restore(department.insertId),1);
  const pendingFaculty = await Faculty.save(null,{ full_name:'Pending faculty',email:suffix+'-pending@example.test',
    department_id:department.insertId,designation_id:designation.insertId,qualification:'Test',joining_date:'2025-01-01' });
  const pendingRecord = await Faculty.getById(pendingFaculty);
  await Faculty.save(pendingFaculty,{ employment_status:'on_leave' });
  const Auth = require('./auth.model');
  assert.equal(await Auth.issueCode('faculty',pendingRecord.faculty_code,randomBytes(32).toString('hex')),false);
  await Faculty.save(pendingFaculty,{ employment_status:'active' });
  assert.equal(await Auth.issueCode('faculty',pendingRecord.faculty_code,randomBytes(32).toString('hex')),true);
  const allocations=require('./subjectAllocation.model');
  const race=await Promise.allSettled([
    Faculty.save(pendingFaculty,{employment_status:'on_leave'}),
    allocations.save(null,{faculty_id:pendingFaculty,course_subject_id:1,section_id:1})
  ]);
  assert.ok(race.some(result=>result.status==='fulfilled'));
  const [[raceState]]=await pool.execute("SELECT f.employment_status,(SELECT COUNT(*) FROM subject_allocations a WHERE a.faculty_id=f.id AND a.status='active') AS active_allocations FROM faculty f WHERE f.id=?",[pendingFaculty]);
  assert.ok(raceState.employment_status==='active' || Number(raceState.active_allocations)===0);
});
