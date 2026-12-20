const db=require('../config/db');
const rules=require('./attendanceRules');
const fail=(status,message)=>Object.assign(new Error(message),{status});
let archiveColumnReady=false;async function hasArchiveColumn(){if(archiveColumnReady)return true;const [r]=await db.execute("SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='attendance_sessions' AND COLUMN_NAME='status'");if(r.length)archiveColumnReady=true;return archiveColumnReady;}
const scope=`FROM attendance_sessions sess JOIN subject_allocations a ON a.id=sess.allocation_id JOIN faculty f ON f.id=a.faculty_id JOIN institutional_identities fi ON fi.id=f.identity_id JOIN course_subjects cs ON cs.id=a.course_subject_id JOIN subjects sub ON sub.id=cs.subject_id JOIN courses co ON co.id=cs.course_id JOIN semesters sem ON sem.id=cs.semester_id JOIN sections sec ON sec.id=a.section_id JOIN academic_years ay ON ay.id=sec.academic_year_id LEFT JOIN batches b ON b.id=a.batch_id`;
const metadata=`sess.id,sess.allocation_id,DATE_FORMAT(sess.session_date,'%Y-%m-%d') AS session_date,fi.full_name AS faculty_name,sub.name AS subject_name,sub.code AS subject_code,co.id AS course_id,co.name AS course_name,sem.id AS semester_id,sem.name AS semester_name,ay.id AS academic_year_id,ay.name AS academic_year_name,sec.id AS section_id,sec.name AS section_name,b.name AS batch_name`;
function visibility(auth,studentAlias='st'){
  if(auth.role==='admin')return {sql:'1=1',params:[]};
  if(auth.role==='faculty')return {sql:'f.identity_id=(SELECT identity_id FROM users WHERE id=?)',params:[auth.id]};
  if(auth.role==='student')return {sql:`${studentAlias}.identity_id=(SELECT identity_id FROM users WHERE id=?)`,params:[auth.id]};
  throw fail(403,'Forbidden.');
}
async function allocation(c,id,auth){
  if(!['admin','faculty'].includes(auth.role))throw fail(403,'Forbidden.');
  const [rows]=await c.execute(`SELECT a.id,a.section_id,a.batch_id,cs.course_id,cs.semester_id,sec.academic_year_id FROM subject_allocations a JOIN faculty f ON f.id=a.faculty_id JOIN institutional_identities fi ON fi.id=f.identity_id JOIN departments fd ON fd.id=f.department_id JOIN course_subjects cs ON cs.id=a.course_subject_id JOIN subjects su ON su.id=cs.subject_id JOIN departments sd ON sd.id=su.department_id JOIN courses co ON co.id=cs.course_id JOIN departments dep ON dep.id=co.department_id JOIN semesters sem ON sem.id=cs.semester_id JOIN sections sec ON sec.id=a.section_id JOIN academic_years ay ON ay.id=sec.academic_year_id LEFT JOIN batches b ON b.id=a.batch_id WHERE a.id=? AND a.status='active' AND f.status='active' AND f.employment_status='active' AND fi.status='active' AND fd.status='active' AND cs.status='active' AND su.status='active' AND sd.status='active' AND co.status='active' AND dep.status='active' AND sem.status='active' AND sec.status='active' AND ay.status='active' AND sec.course_id=cs.course_id AND sec.semester_id=cs.semester_id AND (a.batch_id IS NULL OR (b.section_id=sec.id AND b.status='active')) ${auth.role==='faculty'?'AND f.identity_id=(SELECT identity_id FROM users WHERE id=?)':''} FOR UPDATE`,auth.role==='faculty'?[id,auth.id]:[id]);
  if(!rows.length)throw fail(403,'Allocation is unavailable or not assigned to you.');return rows[0];
}
async function allocations(auth,o){
  if(!['admin','faculty'].includes(auth.role))throw fail(403,'Forbidden.');let where="a.status='active' AND f.status='active' AND f.employment_status='active' AND fi.status='active' AND fd.status='active' AND cs.status='active' AND sub.status='active' AND sd.status='active' AND co.status='active' AND cd.status='active' AND sem.status='active' AND sec.status='active' AND ay.status='active' AND sec.course_id=cs.course_id AND sec.semester_id=cs.semester_id AND (a.batch_id IS NULL OR (b.status='active' AND b.section_id=sec.id))",params=[];
  if(auth.role==='faculty'){where+=' AND f.identity_id=(SELECT identity_id FROM users WHERE id=?)';params.push(auth.id);}
  for(const [k,col] of Object.entries({academic_year_id:'ay.id',course_id:'co.id',semester_id:'sem.id',section_id:'sec.id'}))if(o[k]){where+=` AND ${col}=?`;params.push(o[k]);}
  const from=`FROM subject_allocations a JOIN faculty f ON f.id=a.faculty_id JOIN institutional_identities fi ON fi.id=f.identity_id JOIN departments fd ON fd.id=f.department_id JOIN course_subjects cs ON cs.id=a.course_subject_id JOIN subjects sub ON sub.id=cs.subject_id JOIN departments sd ON sd.id=sub.department_id JOIN courses co ON co.id=cs.course_id JOIN departments cd ON cd.id=co.department_id JOIN semesters sem ON sem.id=cs.semester_id JOIN sections sec ON sec.id=a.section_id JOIN academic_years ay ON ay.id=sec.academic_year_id LEFT JOIN batches b ON b.id=a.batch_id`;
  const page=Number(o.page)||1,limit=Number(o.limit)||10;const [data]=await db.execute(`SELECT a.id,fi.full_name AS faculty_name,sub.name AS subject_name,sub.code AS subject_code,co.name AS course_name,sem.name AS semester_name,sec.name AS section_name,ay.name AS academic_year_name,b.name AS batch_name ${from} WHERE ${where} ORDER BY sub.name,a.id LIMIT ? OFFSET ?`,[...params,limit,(page-1)*limit]);const [[count]]=await db.execute(`SELECT COUNT(*) total ${from} WHERE ${where}`,params);return {data,pagination:{page,limit,total:count.total,totalPages:Math.ceil(count.total/limit)}};
}
async function eligible(c,a){const [rows]=await c.execute(`SELECT st.id,st.student_id,ii.full_name FROM students st JOIN institutional_identities ii ON ii.id=st.identity_id WHERE st.section_id=? AND st.course_id=? AND st.semester_id=? AND st.academic_year_id=? AND st.status='active' AND st.enrollment_status='enrolled' AND ii.status='active' AND (? IS NULL OR st.batch_id=?) ORDER BY ii.full_name,st.id`,[a.section_id,a.course_id,a.semester_id,a.academic_year_id,a.batch_id,a.batch_id]);return rows;}
async function roster(id,auth){const c=await db.getConnection();try{await c.beginTransaction();const a=await allocation(c,id,auth);const rows=await eligible(c,a);await c.commit();return rows;}catch(e){await c.rollback();throw e;}finally{c.release();}}
function filters(auth,o,archivable){const v=visibility(auth),where=[v.sql],params=[...v.params];if(auth.role==='student')where.push('sess.session_date<=DATE(UTC_TIMESTAMP() + INTERVAL 330 MINUTE)');if(archivable){where.push('sess.status=?');params.push(auth.role==='admin'&&o.status==='archived'?'archived':'active');}else if(o.status==='archived'){where.push('1=0');}for(const [k,col] of Object.entries({academic_year_id:'ay.id',department_id:'co.department_id',course_id:'co.id',semester_id:'sem.id',section_id:'sec.id',batch_id:'a.batch_id',subject_id:'sub.id',allocation_id:'sess.allocation_id',student_id:'st.id',date:'sess.session_date'}))if(o[k]){where.push(`${col}=?`);params.push(o[k]);}if(o.date_from){where.push('sess.session_date>=?');params.push(o.date_from);}if(o.date_to){where.push('sess.session_date<=?');params.push(o.date_to);}if(o.search){where.push('(sub.name LIKE ? OR sub.code LIKE ? OR fi.full_name LIKE ? OR co.name LIKE ?)');for(let i=0;i<4;i++)params.push(`%${o.search}%`);}return {sql:where.join(' AND '),params};}
async function report(auth,o){o={...o,status:'active'};const [[scope]]=await db.execute('SELECT co.id FROM academic_years ay JOIN courses co ON co.id=? JOIN semesters sem ON sem.id=? AND sem.course_id=co.id WHERE ay.id=? AND co.department_id=?',[o.course_id,o.semester_id,o.academic_year_id,o.department_id]);if(!scope)throw fail(400,'Selected academic hierarchy is invalid.');return list(auth,o);}
const recordsJoin='JOIN attendance_records ar ON ar.session_id=sess.id JOIN students st ON st.id=ar.student_id';
const matchesAllocation = alias => `${alias}.section_id=a.section_id AND ${alias}.course_id=cs.course_id
  AND ${alias}.semester_id=cs.semester_id AND ${alias}.academic_year_id=sec.academic_year_id
  AND (a.batch_id IS NULL OR ${alias}.batch_id=a.batch_id)`;

async function facultySummaryRoster() {
  const [tables] = await db.execute(`SELECT 1 FROM information_schema.tables
    WHERE table_schema=DATABASE() AND table_name='student_enrollment_periods'`);
  // Older attendance can predate enrollment history. Current placement is the only
  // available fallback for those dates, regardless of current enrollment status.
  if (!tables.length) return `AND (${matchesAllocation('st')})`;
  // Sessions store a date, so use enrollment periods overlapping that calendar day.
  const onSessionDate = `ep.student_id=st.id AND ep.opened_at < sess.session_date + INTERVAL 1 DAY
    AND (ep.closed_at IS NULL OR ep.closed_at > sess.session_date)`;
  return `AND (EXISTS (SELECT 1 FROM student_enrollment_periods ep WHERE ${onSessionDate} AND ${matchesAllocation('ep')})
    OR (NOT EXISTS (SELECT 1 FROM student_enrollment_periods ep WHERE ${onSessionDate}) AND ${matchesAllocation('st')}))`;
}
async function list(auth,o){const archivable=await hasArchiveColumn(),page=Number(o.page)||1,limit=Number(o.limit)||10;if(!archivable&&o.status==='archived'&&auth.role==='admin')return {data:[],pagination:{page,limit,total:0,totalPages:0}};const v=filters(auth,o,archivable),sort={date:'sess.session_date',subject:'sub.name',course:'co.name'}[o.sortBy]||'sess.session_date',order=o.sortOrder==='asc'?'ASC':'DESC';const [data]=await db.execute(`SELECT ${metadata},${archivable?'sess.status':"'active'"} AS session_status,COUNT(ar.id) AS recorded,SUM(ar.status='present') AS present,SUM(ar.status='absent') AS absent,SUM(ar.status='late') AS late,SUM(ar.status='excused') AS excused ${scope} ${recordsJoin} WHERE ${v.sql} GROUP BY sess.id,sess.allocation_id,sess.session_date,fi.full_name,sub.name,sub.code,co.id,co.name,sem.id,sem.name,ay.id,ay.name,sec.id,sec.name,b.name${archivable?',sess.status':''} ORDER BY ${sort} ${order},sess.id DESC LIMIT ? OFFSET ?`,[...v.params,limit,(page-1)*limit]);const [[row]]=await db.execute(`SELECT COUNT(DISTINCT sess.id) total ${scope} ${recordsJoin} WHERE ${v.sql}`,v.params);return {data,pagination:{page,limit,total:row.total,totalPages:Math.ceil(row.total/limit)}};}
async function summary(auth,o){const v=filters(auth,{...o,status:'active'},await hasArchiveColumn());const [[r]]=await db.execute(`SELECT COUNT(DISTINCT sess.id) AS sessions,COUNT(ar.id) AS records,SUM(ar.status='present') AS present,SUM(ar.status='absent') AS absent,SUM(ar.status='late') AS late,SUM(ar.status='excused') AS excused ${scope} ${recordsJoin} WHERE ${v.sql} ${auth.role==='faculty'?await facultySummaryRoster():''}`,v.params);const present=Number(r.present||0),late=Number(r.late||0),absent=Number(r.absent||0),denominator=present+late+absent;return {sessions:Number(r.sessions),records:Number(r.records),present,absent,late,excused:Number(r.excused||0),percentage:denominator?Math.round((present+late)*10000/denominator)/100:null};}
async function get(id,auth){const archivable=await hasArchiveColumn(),v=visibility(auth);const statusFilter=archivable&&auth.role!=='admin'?" AND sess.status='active'":'';const [rows]=await db.execute(`SELECT ${metadata},st.id AS student_id,st.student_id AS enrollment_id,ii.full_name,ar.status ${scope} ${recordsJoin} JOIN institutional_identities ii ON ii.id=st.identity_id WHERE sess.id=? AND ${v.sql}${statusFilter} ORDER BY ii.full_name,st.id`,[id,...v.params]);if(!rows.length)throw fail(404,'Attendance session not found or unavailable.');const {student_id,enrollment_id,full_name,status,...session}=rows[0];return {...session,records:rows.map(r=>({student_id:r.student_id,enrollment_id:r.enrollment_id,full_name:r.full_name,status:r.status}))};}
async function corrections(id,auth){
  if(!['admin','faculty'].includes(auth.role))throw fail(403,'Forbidden.');
  await get(id,auth);
  const [rows]=await db.execute('SELECT id,student_id,previous_status,new_status,reason,changed_by,changed_at FROM attendance_corrections WHERE session_id=? ORDER BY id',[id]);
  return rows;
}
async function save(id,auth,input){
  const c=await db.getConnection();
  let lockName=null;
  try{
    await c.beginTransaction();
    const editing=Boolean(id);
    let allocationId=input.allocation_id;
    if(editing){
      const archivable=await hasArchiveColumn();
      const [[session]]=await c.execute(`SELECT allocation_id${archivable?',status':''} FROM attendance_sessions WHERE id=? FOR UPDATE`,[id]);
      if(!session)throw fail(404,'Attendance session not found.');
      if(session.status==='archived')throw fail(409,'Restore this session before editing.');
      allocationId=session.allocation_id;
    }
    if(!editing && input.timetable_entry_id){
      const [[schedule]]=await c.execute(`SELECT id FROM timetable_entries WHERE id=? AND allocation_id=?
        AND status='active' AND publication_status='published' AND weekday=WEEKDAY(?)+1
        AND (effective_from IS NULL OR effective_from<=?) AND (effective_to IS NULL OR effective_to>=?) FOR UPDATE`,
        [input.timetable_entry_id,allocationId,input.session_date,input.session_date,input.session_date]);
      if(!schedule)throw fail(400,'Select a published timetable entry for this allocation and date.');
    }
    const a=await allocation(c,allocationId,auth);
    if(!editing){
      // One writer per class and date, so repeated or concurrent submits cannot create two sessions.
      const [[lk]]=await c.query('SELECT GET_LOCK(?, 10) AS acquired',[`eduerp_att_${allocationId}_${input.session_date}`]);
      if(!lk||!Number(lk.acquired))throw fail(503,'Attendance is being saved for this class. Please retry.');
      lockName=`eduerp_att_${allocationId}_${input.session_date}`;
      if(auth.role==='faculty'){
        if(input.session_date>rules.today())throw fail(400,'Attendance cannot be marked for a future date.');
        const [[dep]]=await c.execute('SELECT department_id FROM courses WHERE id=?',[a.course_id]);
        const holidays=await rules.holidaysFor({academic_year_id:a.academic_year_id,department_id:dep?.department_id,course_id:a.course_id,semester_id:a.semester_id,section_id:a.section_id},input.session_date,input.session_date,c);
        if(holidays.has(input.session_date))throw fail(409,`${input.session_date} is a holiday (${holidays.get(input.session_date)}). No class is held, so attendance cannot be marked.`);
      }
      const [[dupe]]=await c.execute('SELECT id FROM attendance_sessions WHERE allocation_id=? AND session_date=? AND timetable_entry_id <=> ? FOR UPDATE',[allocationId,input.session_date,input.timetable_entry_id||null]);
      if(dupe)throw fail(409,'Attendance has already been submitted for this class session. Open it to make a correction.');
    }
    const eligibleStudents=await eligible(c,a);
    const ids=new Set(eligibleStudents.map(student=>String(student.id))),seen=new Set();
    for(const item of input.records){
      const key=String(item.student_id);
      if(!ids.has(key)||seen.has(key))throw fail(400,'Each attendance record must identify a distinct eligible student.');
      seen.add(key);
    }
    if(!seen.size)throw fail(400,'At least one eligible student is required.');
    let previous=new Map();
    if(editing){
      const [rows]=await c.execute('SELECT student_id,status FROM attendance_records WHERE session_id=? FOR UPDATE',[id]);
      previous=new Map(rows.map(row=>[String(row.student_id),row.status]));
      const changed=input.records.some(item=>previous.get(String(item.student_id))!==item.status);
      if(changed && (typeof input.reason!=='string' || !input.reason.trim() || input.reason.trim().length>500))throw fail(400,'A correction reason is required.');
    }else{
      // Fill timetable_slot_id too: the unique key (allocation_id, session_date, timetable_slot_id) only blocks duplicates when it is set.
      const [result]=input.timetable_entry_id
        ? (await hasSlotColumn(c)
          ? await c.execute('INSERT INTO attendance_sessions (allocation_id,session_date,created_by,timetable_entry_id,timetable_slot_id) VALUES (?,?,?,?,?)',[allocationId,input.session_date,auth.id,input.timetable_entry_id,input.timetable_entry_id])
          : await c.execute('INSERT INTO attendance_sessions (allocation_id,session_date,created_by,timetable_entry_id) VALUES (?,?,?,?)',[allocationId,input.session_date,auth.id,input.timetable_entry_id]))
        : await c.execute('INSERT INTO attendance_sessions (allocation_id,session_date,created_by) VALUES (?,?,?)',[allocationId,input.session_date,auth.id]);
      id=result.insertId;
    }
    for(const item of input.records){
      const oldStatus=previous.get(String(item.student_id));
      if(editing && oldStatus===item.status)continue;
      await c.execute('INSERT INTO attendance_records (session_id,student_id,status) VALUES (?,?,?) ON DUPLICATE KEY UPDATE status=VALUES(status)',[id,item.student_id,item.status]);
      if(editing)await c.execute('INSERT INTO attendance_corrections (session_id,student_id,previous_status,new_status,reason,changed_by) VALUES (?,?,?,?,?,?)',[id,item.student_id,oldStatus||null,item.status,input.reason.trim(),auth.id]);
    }
    await c.commit();return id;
  }catch(e){await c.rollback();if(e.code==='ER_DUP_ENTRY')throw fail(409,'Attendance already exists for this allocation and date.');throw e;}finally{if(lockName){try{await c.query('SELECT RELEASE_LOCK(?)',[lockName]);}catch{}}c.release();}
}
let slotColumn=null;
async function hasSlotColumn(c){if(slotColumn!==null)return slotColumn;try{const [[r]]=await c.execute("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='attendance_sessions' AND COLUMN_NAME='timetable_slot_id'");slotColumn=Number(r?.n)>0;}catch{slotColumn=false;}return slotColumn;}
async function setStatus(id,auth,status){if(auth.role!=='admin')throw fail(403,'Forbidden.');if(!await hasArchiveColumn())throw fail(503,'Attendance archive requires migration 084.');const [r]=await db.execute('UPDATE attendance_sessions SET status=? WHERE id=? AND status<>?',[status,id,status]);if(!r.affectedRows){const [[row]]=await db.execute('SELECT id FROM attendance_sessions WHERE id=?',[id]);if(!row)throw fail(404,'Attendance session not found.');throw fail(409,'Session already has this status.');}}
async function studentDashboard(auth) {
  if (auth.role !== 'student') throw fail(403, 'Forbidden.');
  const visible = filters(auth, { status: 'active' }, await hasArchiveColumn());
  const [records] = await db.execute(`
    SELECT sem.id AS semester_id, sem.name AS semester_name, sub.id AS subject_id,
           sub.code AS subject_code, sub.name AS subject_name,
           SUM(ar.status = 'present') AS present, SUM(ar.status = 'absent') AS absent,
           SUM(ar.status = 'late') AS late, SUM(ar.status = 'excused') AS excused
    ${scope} ${recordsJoin}
    WHERE ${visible.sql} AND sess.session_date <= DATE(UTC_TIMESTAMP() + INTERVAL 330 MINUTE)
    GROUP BY sem.id, sem.name, sub.id, sub.code, sub.name
    ORDER BY sem.id, sub.name
  `, visible.params);
  const [subjects] = await db.execute(`
    SELECT DISTINCT sm.id AS semester_id, sm.name AS semester_name,
           sub.id AS subject_id, sub.code AS subject_code, sub.name AS subject_name
    FROM users u JOIN students st ON st.identity_id = u.identity_id
    JOIN subject_allocations a ON a.section_id = st.section_id
      AND (a.batch_id IS NULL OR a.batch_id = st.batch_id)
    JOIN course_subjects cs ON cs.id = a.course_subject_id
      AND cs.course_id = st.course_id AND cs.semester_id = st.semester_id
    JOIN semesters sm ON sm.id = cs.semester_id
    JOIN sections sec ON sec.id = a.section_id AND sec.academic_year_id = st.academic_year_id
    JOIN subjects sub ON sub.id = cs.subject_id
    WHERE u.id = ? AND st.status = 'active' AND st.enrollment_status = 'enrolled'
      AND a.status = 'active' AND cs.status = 'active' AND sub.status = 'active'
    ORDER BY sub.name
  `, [auth.id]);
  return { records, subjects };
}

module.exports={allocations,roster,list,summary,get,corrections,save,report,setStatus,studentDashboard,hasArchiveColumn};
