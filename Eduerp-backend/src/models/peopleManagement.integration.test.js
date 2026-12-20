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

test('department and faculty dependencies use isolated MySQL', {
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
  const Faculty = require('./faculty.model');
  const Department = require('./department.model');
  const suffix = randomBytes(5).toString('hex');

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
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const sessionApi = require('../middleware/session');
  async function login(id, role) {
    let cookie;
    assert.equal(await sessionApi.create({ id,role },{ cookie: (name,value) => { cookie = name + '=' + value; } }),true);
    return cookie;
  }
  const facultyCookie = await login(facultyUser.insertId,'faculty');
  const server = require('../app').listen(0,'127.0.0.1');
  await new Promise((resolve,reject) => { server.once('listening',resolve); server.once('error',reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  async function request(url,cookie) {
    return fetch('http://127.0.0.1:' + server.address().port + '/api' + url,{ headers:{ cookie } });
  }
  assert.equal((await request('/faculty/me/students',facultyCookie)).status,200);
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
