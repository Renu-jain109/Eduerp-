'use strict';

const db = require('../config/db');
const fail = (status, message) => Object.assign(new Error(message), { status });

// Explicit, one-student operation. The amount is a snapshot of the latest
// revision effective today; future and cancelled revisions do not apply.
async function generate({ student_id, structure_id, due_date }, actor) {
  if (actor?.role !== 'admin' || !Number.isSafeInteger(Number(actor.id)) || Number(actor.id) < 1) throw fail(403, 'Forbidden.');
  if (!Number.isSafeInteger(Number(student_id)) || Number(student_id) < 1 || !Number.isSafeInteger(Number(structure_id)) || Number(structure_id) < 1 || !/^\d{4}-\d{2}-\d{2}$/.test(String(due_date || ''))) throw fail(400, 'Select a student, fee structure and due date.');
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [[student]] = await c.execute("SELECT s.id,s.course_id,s.academic_year_id FROM students s JOIN institutional_identities i ON i.id=s.identity_id WHERE s.id=? AND s.status='active' AND s.enrollment_status='enrolled' AND i.status='active' FOR UPDATE", [student_id]);
    if (!student) throw fail(404, 'Eligible student not found.');
    const [[structure]] = await c.execute("SELECT id,name,course_id,academic_year_id,amount,effective_from FROM fee_structures WHERE id=? AND status='active' AND effective_from<=CURDATE() FOR UPDATE", [structure_id]);
    if (!structure || Number(structure.academic_year_id) !== Number(student.academic_year_id) || (structure.course_id != null && Number(structure.course_id) !== Number(student.course_id))) throw fail(400, 'Fee structure does not apply to this student and academic year.');
    const [[existing]] = await c.execute('SELECT id FROM fee_dues WHERE student_id=? AND structure_id=? FOR UPDATE', [student_id, structure_id]);
    if (existing) throw fail(409, 'A due already exists for this student and fee structure.');
    const [[revision]] = await c.execute("SELECT new_amount FROM fee_structure_revisions WHERE structure_id=? AND status='scheduled' AND effective_from<=CURDATE() ORDER BY effective_from DESC,id DESC LIMIT 1", [structure_id]);
    const amount = revision?.new_amount ?? structure.amount;
    const [result] = await c.execute('INSERT INTO fee_dues (student_id,academic_year_id,structure_id,title,amount,due_date,created_by,updated_by) VALUES (?,?,?,?,?,?,?,?)', [student_id, student.academic_year_id, structure_id, structure.name, amount, due_date, actor.id, actor.id]);
    await c.execute("INSERT INTO fee_events (due_id,student_id,action,amount,description,performed_by,performer_name) VALUES (?,?,'due_created',?,?,?,?)", [result.insertId, student_id, amount, `Due generated from fee structure ${structure_id}.`, actor.id, actor.name || null]);
    await c.commit();
    return result.insertId;
  } catch (e) {
    await c.rollback();
    if (e.code === 'ER_DUP_ENTRY') throw fail(409, 'A due already exists for this student and fee structure.');
    throw e;
  } finally { c.release(); }
}

module.exports = { generate };
