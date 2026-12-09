const db = require('../config/db');
const fail = (status, message) => Object.assign(new Error(message), { status });
const base = `FROM subject_allocations a
 JOIN faculty f ON f.id=a.faculty_id JOIN institutional_identities fi ON fi.id=f.identity_id
 JOIN course_subjects cs ON cs.id=a.course_subject_id JOIN subjects su ON su.id=cs.subject_id
 JOIN courses c ON c.id=cs.course_id JOIN departments d ON d.id=c.department_id
 JOIN semesters sem ON sem.id=cs.semester_id JOIN sections sec ON sec.id=a.section_id
 JOIN academic_years ay ON ay.id=sec.academic_year_id LEFT JOIN batches b ON b.id=a.batch_id`;
const fields = `a.id,a.faculty_id,fi.full_name AS faculty_name,f.faculty_code,
 a.course_subject_id,cs.subject_id,su.name AS subject_name,su.code AS subject_code,
 c.id AS course_id,c.name AS course_name,d.id AS department_id,d.name AS department_name,
 sem.id AS semester_id,sem.name AS semester_name,sec.id AS section_id,sec.name AS section_name,
 ay.id AS academic_year_id,ay.name AS academic_year_name,a.batch_id,b.name AS batch_name,
 a.status,a.created_at,a.updated_at`;
function where(o) {
  const clauses=[],params=[];
  if(o.search){ clauses.push('(fi.full_name LIKE ? OR f.faculty_code LIKE ? OR su.name LIKE ? OR su.code LIKE ?)'); for(let i=0;i<4;i++)params.push(`%${o.search}%`); }
  for(const [key,col] of Object.entries({status:'a.status',department_id:'d.id',academic_year_id:'ay.id',course_id:'c.id',semester_id:'sem.id',section_id:'sec.id',faculty_id:'f.id'})) if(o[key]) {clauses.push(`${col}=?`);params.push(o[key]);}
  return { sql:clauses.length?' WHERE '+clauses.join(' AND '):'',params };
}
async function list(o) {
  const filter=where(o),sort={faculty:'fi.full_name',subject:'su.name',course:'c.name',created_at:'a.created_at'}[o.sortBy]||'a.created_at',direction=o.sortOrder==='asc'?'ASC':'DESC';
  const page=Number(o.page)||1,limit=Number(o.limit)||10;
  const [data]=await db.execute(`SELECT ${fields} ${base}${filter.sql} ORDER BY ${sort} ${direction},a.id DESC LIMIT ? OFFSET ?`,[...filter.params,limit,(page-1)*limit]);
  const [[count]]=await db.execute(`SELECT COUNT(*) AS total ${base}${filter.sql}`,filter.params);
  return {data,pagination:{page,limit,total:count.total,totalPages:Math.ceil(count.total/limit)}};
}
async function get(id) {const [rows]=await db.execute(`SELECT ${fields} ${base} WHERE a.id=?`,[id]);return rows[0]||null;}
async function summary() {const [[row]]=await db.execute("SELECT COUNT(*) AS total, SUM(status='active') AS active, COUNT(DISTINCT CASE WHEN status='active' THEN faculty_id END) AS faculty FROM subject_allocations");return {total:Number(row.total),active:Number(row.active||0),faculty:Number(row.faculty)};}
async function eligibleMappings(courseId,semesterId,page=1,limit=100) {
  const from=`FROM course_subjects cs JOIN subjects s ON s.id=cs.subject_id JOIN departments sd ON sd.id=s.department_id JOIN courses c ON c.id=cs.course_id JOIN departments cd ON cd.id=c.department_id JOIN semesters sem ON sem.id=cs.semester_id WHERE cs.course_id=? AND cs.semester_id=? AND cs.status='active' AND s.status='active' AND sd.status='active' AND c.status='active' AND cd.status='active' AND sem.status='active' AND sem.course_id=c.id`;
  const [data]=await db.execute(`SELECT cs.id,cs.subject_id,s.name,s.code ${from} ORDER BY s.name,s.id LIMIT ? OFFSET ?`,[courseId,semesterId,limit,(page-1)*limit]);
  const [[count]]=await db.execute(`SELECT COUNT(*) AS total ${from}`,[courseId,semesterId]);return {data,pagination:{page,limit,total:count.total,totalPages:Math.ceil(count.total/limit)}};
}
async function eligibleFaculty(page=1,limit=100) {
  const from="FROM faculty f JOIN institutional_identities i ON i.id=f.identity_id JOIN departments d ON d.id=f.department_id WHERE f.status='active' AND f.employment_status='active' AND i.status='active' AND d.status='active'";
  const [data]=await db.execute(`SELECT f.id,f.faculty_code,i.full_name ${from} ORDER BY i.full_name,f.id LIMIT ? OFFSET ?`,[limit,(page-1)*limit]);
  const [[count]]=await db.execute(`SELECT COUNT(*) AS total ${from}`);return {data,pagination:{page,limit,total:count.total,totalPages:Math.ceil(count.total/limit)}};
}
async function validate(c,v) {
  const [faculty]=await c.execute("SELECT f.id FROM faculty f JOIN institutional_identities i ON i.id=f.identity_id JOIN departments d ON d.id=f.department_id WHERE f.id=? AND f.status='active' AND f.employment_status='active' AND i.status='active' AND d.status='active' FOR UPDATE",[v.faculty_id]);
  const [scope]=await c.execute(`SELECT cs.id FROM course_subjects cs JOIN subjects su ON su.id=cs.subject_id JOIN departments sd ON sd.id=su.department_id JOIN courses co ON co.id=cs.course_id JOIN departments d ON d.id=co.department_id JOIN semesters sem ON sem.id=cs.semester_id JOIN sections sec ON sec.course_id=co.id AND sec.semester_id=sem.id JOIN academic_years ay ON ay.id=sec.academic_year_id WHERE cs.id=? AND sec.id=? AND cs.status='active' AND su.status='active' AND sd.status='active' AND co.status='active' AND d.status='active' AND sem.status='active' AND sem.course_id=co.id AND sec.status='active' AND ay.status='active' FOR UPDATE`,[v.course_subject_id,v.section_id]);
  if(!faculty.length||!scope.length)throw fail(400,'Select active faculty and a section matching an active curriculum mapping.');
  if(v.batch_id){const [b]=await c.execute("SELECT id FROM batches WHERE id=? AND section_id=? AND status='active' FOR UPDATE",[v.batch_id,v.section_id]);if(!b.length)throw fail(400,'Select an active batch belonging to the section.');}
}
async function preventOverlap(c,v,id) {
  const [rows]=await c.execute("SELECT id FROM subject_allocations WHERE faculty_id=? AND course_subject_id=? AND section_id=? AND status='active' AND id<>? AND (batch_id IS NULL OR ? IS NULL OR batch_id=?) LIMIT 1 FOR UPDATE",[v.faculty_id,v.course_subject_id,v.section_id,id||0,v.batch_id||null,v.batch_id||null]);
  if(rows.length)throw fail(409,'This faculty assignment overlaps an existing section or batch assignment.');
}
async function save(id,data) {
  const c=await db.getConnection();try{await c.beginTransaction();let old;
    if(id){const [[row]]=await c.execute('SELECT * FROM subject_allocations WHERE id=? FOR UPDATE',[id]);if(!row)throw fail(404,'Allocation not found.');if(row.status!=='active')throw fail(409,'Restore the allocation before editing.');const [used]=await c.execute('SELECT id FROM attendance_sessions WHERE allocation_id=? LIMIT 1 FOR UPDATE',[id]);if(used.length)throw fail(409,'An allocation with attendance cannot be edited.');old=row;}
    const v={...old,...data};await validate(c,v);await preventOverlap(c,v,id);
    if(id)await c.execute('UPDATE subject_allocations SET faculty_id=?,course_subject_id=?,section_id=?,batch_id=? WHERE id=?',[v.faculty_id,v.course_subject_id,v.section_id,v.batch_id||null,id]);
    else {const [r]=await c.execute('INSERT INTO subject_allocations (faculty_id,course_subject_id,section_id,batch_id) VALUES (?,?,?,?)',[v.faculty_id,v.course_subject_id,v.section_id,v.batch_id||null]);id=r.insertId;}
    await c.commit();return id;
  }catch(e){await c.rollback();if(['ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT'].includes(e.code))throw fail(409,'Academic records changed concurrently. Retry the operation.');if(e.code==='ER_DUP_ENTRY')throw fail(409,'This faculty assignment already exists; restore it if archived.');throw e;}finally{c.release();}
}
async function setStatus(id,status){const c=await db.getConnection();try{await c.beginTransaction();const [[row]]=await c.execute('SELECT * FROM subject_allocations WHERE id=? FOR UPDATE',[id]);if(!row)throw fail(404,'Allocation not found.');if(row.status===status)throw fail(409,'Allocation already has this status.');if(status==='inactive'){const [used]=await c.execute('SELECT id FROM attendance_sessions WHERE allocation_id=? LIMIT 1 FOR UPDATE',[id]);if(used.length)throw fail(409,'Allocations with attendance cannot be archived.');}else {await validate(c,row);await preventOverlap(c,row,id);}await c.execute('UPDATE subject_allocations SET status=? WHERE id=?',[status,id]);await c.commit();}catch(e){await c.rollback();if(['ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT'].includes(e.code))throw fail(409,'Academic records changed concurrently. Retry the operation.');throw e;}finally{c.release();}}
module.exports={list,get,summary,eligibleMappings,eligibleFaculty,save,setStatus};
