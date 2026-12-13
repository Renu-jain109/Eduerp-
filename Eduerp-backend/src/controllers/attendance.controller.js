const model=require('../models/attendance.model'),{validationResult}=require('express-validator');
const activity=require('../models/activityLog.model');
const valid=(req,res)=>{const e=validationResult(req);if(e.isEmpty())return true;res.status(400).json({success:false,message:'Validation failed.',errors:e.array()});return false;};
const error=(res,e)=>res.status(e.status||500).json({success:false,message:e.status?e.message:'Unable to process attendance.'});
async function allocations(req,res){if(!valid(req,res))return;try{res.json({success:true,...await model.allocations(req.auth,req.query)});}catch(e){error(res,e);}}
async function roster(req,res){if(!valid(req,res))return;try{res.json({success:true,data:await model.roster(req.query.allocation_id,req.auth)});}catch(e){error(res,e);}}
async function list(req,res){if(!valid(req,res))return;try{res.json({success:true,...await model.list(req.auth,req.query)});}catch(e){error(res,e);}}
async function summary(req,res){if(!valid(req,res))return;try{res.json({success:true,data:await model.summary(req.auth,req.query)});}catch(e){error(res,e);}}
async function report(req,res){if(!valid(req,res))return;try{res.json({success:true,...await model.report(req.auth,req.query)});}catch(e){error(res,e);}}
async function get(req,res){if(!valid(req,res))return;try{res.json({success:true,data:await model.get(req.params.id,req.auth)});}catch(e){error(res,e);}}
async function corrections(req,res){if(!valid(req,res))return;try{res.json({success:true,data:await model.corrections(req.params.id,req.auth)});}catch(e){error(res,e);}}
async function save(req,res){if(!valid(req,res))return;try{const id=await model.save(req.params.id,req.auth,req.body);await activity.record({userId:req.auth.id,performerName:req.auth.name,role:req.auth.role,module:'attendance',action:req.params.id?'updated':'created',entityId:Number(id),description:req.params.id?'Attendance session corrected.':'Attendance session created.'});res.status(req.params.id?200:201).json({success:true,message:'Attendance saved.',data:await model.get(id,req.auth)});}catch(e){error(res,e);}}
async function setStatus(req,res){if(!valid(req,res))return;try{const action=req.params.action;await model.setStatus(req.params.id,req.auth,action==='archive'?'archived':'active');await activity.record({userId:req.auth.id,performerName:req.auth.name,module:'attendance',action:action==='archive'?'archived':'restored',entityId:Number(req.params.id),description:`Attendance session ${action==='archive'?'archived':'restored'}.`});res.json({success:true,message:`Attendance session ${action==='archive'?'archived':'restored'}.`});}catch(e){error(res,e);}}

// ─── getStudentAttendance ─────────────────────────────────────────────────────
// GET /attendance/student/:studentId
// Returns per-subject attendance breakdown for a student.
// Students can only view their own record. Parents can view their linked child.
async function getStudentAttendance(req, res) {
  if (!valid(req, res)) return;
  try {
    const studentId = Number(req.params.studentId);
    const pool = require('../config/db');
    const { getPolicy } = require('./attendancePolicy.controller');

    // Authorization
    if (req.auth.role === 'student') {
      const [own] = await pool.execute(
        'SELECT st.id FROM students st JOIN users u ON u.identity_id=st.identity_id WHERE u.id=? AND st.id=? LIMIT 1',
        [req.auth.id, studentId]
      );
      if (!own.length) return res.status(403).json({ success: false, message: 'Forbidden.' });
    } else if (req.auth.role === 'parent') {
      const [rel] = await pool.execute(
        `SELECT ps.student_identity_id
         FROM parent_student_relationships ps
         JOIN users pu ON pu.identity_id=ps.parent_identity_id
         JOIN students st ON st.identity_id=ps.student_identity_id
         WHERE pu.id=? AND st.id=? AND ps.verified_at IS NOT NULL LIMIT 1`,
        [req.auth.id, studentId]
      );
      if (!rel.length) return res.status(403).json({ success: false, message: 'Forbidden.' });
    } else if (!['admin', 'faculty'].includes(req.auth.role)) {
      return res.status(403).json({ success: false, message: 'Forbidden.' });
    }

    // Resolve course_id for policy
    const [stuRows] = await pool.execute(
      `SELECT st.course_id FROM students st WHERE st.id=? AND st.status='active' LIMIT 1`,
      [studentId]
    );
    const courseId = stuRows.length ? stuRows[0].course_id : null;
    const policy = await getPolicy(courseId);
    const requiredPct = policy.minimumPercentage;

    const [rows] = await pool.execute(
      `SELECT
         sub.id                                 AS subject_id,
         sub.code                               AS subject_code,
         sub.name                               AS subject_name,
         sem.id                                 AS semester_id,
         sem.name                               AS semester_name,
         COUNT(DISTINCT sess.id)                AS total_classes,
         SUM(ar.status IN ('present','late'))   AS attended
       FROM attendance_sessions sess
       JOIN subject_allocations a  ON a.id=sess.allocation_id
       JOIN course_subjects cs     ON cs.id=a.course_subject_id
       JOIN subjects sub           ON sub.id=cs.subject_id
       JOIN semesters sem           ON sem.id=cs.semester_id
       JOIN sections sec            ON sec.id=a.section_id
       JOIN attendance_records ar  ON ar.session_id=sess.id AND ar.student_id=?
       WHERE a.status='active' AND cs.status='active' AND sub.status='active'
       GROUP BY sub.id, sub.code, sub.name, sem.id, sem.name
       ORDER BY sem.id, sub.name`,
      [studentId]
    );

    const data = rows.map(r => {
      const total = Number(r.total_classes || 0);
      const attended = Number(r.attended || 0);
      const percentage = total > 0 ? Math.round((attended * 10000) / total) / 100 : 0;
      return {
        subject_id: r.subject_id,
        subject_code: r.subject_code,
        subject_name: r.subject_name,
        semester_id: r.semester_id,
        semester_name: r.semester_name,
        total_classes: total,
        attended,
        percentage,
        eligible: total > 0 && percentage >= requiredPct,
        required_percentage: requiredPct,
      };
    });

    return res.json({ success: true, data });
  } catch (e) {
    error(res, e);
  }
}

// ─── getSubjectAttendance ─────────────────────────────────────────────────────
// GET /attendance/subject/:subjectId?academicYearId=&sectionId=
// Returns student-wise attendance breakdown for a subject.
// Faculty can only view subjects allocated to them.
async function getSubjectAttendance(req, res) {
  if (!valid(req, res)) return;
  try {
    const subjectId = Number(req.params.subjectId);
    const academicYearId = Number(req.query.academicYearId);
    const sectionId = req.query.sectionId ? Number(req.query.sectionId) : null;
    const pool = require('../config/db');
    const { getPolicy } = require('./attendancePolicy.controller');

    if (!Number.isInteger(subjectId) || subjectId < 1 ||
        !Number.isInteger(academicYearId) || academicYearId < 1) {
      return res.status(400).json({ success: false, message: 'subjectId and academicYearId are required positive integers.' });
    }

    // Faculty authorization: must own an allocation for this subject
    if (req.auth.role === 'faculty') {
      const params = [subjectId, academicYearId, req.auth.id];
      const sectionFilter = sectionId ? ' AND sec.id=?' : '';
      if (sectionId) params.push(sectionId);
      const [authRows] = await pool.execute(
        `SELECT a.id FROM subject_allocations a
         JOIN course_subjects cs ON cs.id=a.course_subject_id
         JOIN subjects sub       ON sub.id=cs.subject_id
         JOIN sections sec       ON sec.id=a.section_id
         JOIN faculty f          ON f.id=a.faculty_id
         JOIN users u            ON u.identity_id=f.identity_id
         WHERE sub.id=? AND sec.academic_year_id=? AND u.id=? AND a.status='active'${sectionFilter}
         LIMIT 1`,
        params
      );
      if (!authRows.length) return res.status(403).json({ success: false, message: 'Forbidden.' });
    } else if (req.auth.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Forbidden.' });
    }

    const policy = await getPolicy(null);
    const requiredPct = policy.minimumPercentage;

    const params = [subjectId, academicYearId];
    const sectionFilter = sectionId ? ' AND sec.id=?' : '';
    if (sectionId) params.push(sectionId);
    const courseFilter = req.query.courseId ? ' AND cs.course_id=?' : '';
    if (req.query.courseId) params.push(Number(req.query.courseId));
    const activeSessions = await model.hasArchiveColumn() ? " AND sess.status='active'" : '';
    const facultyScope = req.auth.role === 'faculty' ? ' AND EXISTS (SELECT 1 FROM faculty own_f JOIN users own_u ON own_u.identity_id=own_f.identity_id WHERE own_f.id=a.faculty_id AND own_u.id=?)' : '';
    if (req.auth.role === 'faculty') params.push(req.auth.id);

    const [rows] = await pool.execute(
      `SELECT
         st.id                                                AS student_id,
         st.student_id                                        AS enrollment_id,
         ii.full_name,
         COUNT(DISTINCT sess.id)                             AS total_classes,
         SUM(ar.status IN ('present','late'))                AS attended
       FROM students st
       JOIN institutional_identities ii ON ii.id=st.identity_id
       JOIN attendance_records ar       ON ar.student_id=st.id
       JOIN attendance_sessions sess    ON sess.id=ar.session_id
       JOIN subject_allocations a       ON a.id=sess.allocation_id
       JOIN course_subjects cs          ON cs.id=a.course_subject_id
       JOIN subjects sub                ON sub.id=cs.subject_id
       JOIN sections sec                ON sec.id=a.section_id
       WHERE sub.id=? AND sec.academic_year_id=?
         AND a.status='active' AND cs.status='active' AND ar.status <> 'excused'${sectionFilter}${courseFilter}${activeSessions}${facultyScope}
       GROUP BY st.id, st.student_id, ii.full_name
       ORDER BY ii.full_name, st.id`,
      params
    );

    const data = rows.map(r => {
      const total = Number(r.total_classes || 0);
      const attended = Number(r.attended || 0);
      const percentage = total > 0 ? Math.round((attended * 10000) / total) / 100 : 0;
      return {
        student_id: r.student_id,
        enrollment_id: r.enrollment_id,
        full_name: r.full_name,
        total_classes: total,
        attended,
        percentage,
        eligible: total > 0 && percentage >= requiredPct,
      };
    });

    return res.json({ success: true, data });
  } catch (e) {
    error(res, e);
  }
}

// ─── bulkMarkAttendance ───────────────────────────────────────────────────────
// POST /attendance/sessions/:id/bulk
// Marks attendance for multiple students in one transaction.
async function bulkMarkAttendance(req, res) {
  if (!valid(req, res)) return;
  const pool = require('../config/db');
  const conn = await pool.getConnection();
  try {
    const sessionId = Number(req.params.id);
    const records = req.body.records;

    if (!Array.isArray(records) || records.length === 0) {
      return res.status(400).json({ success: false, message: 'records must be a non-empty array.' });
    }

    await conn.beginTransaction();

    // Verify the session exists and the faculty is authorized
    const [[session]] = await conn.execute(
      `SELECT sess.id, sess.allocation_id, a.section_id, a.batch_id,
              cs.course_id, cs.semester_id, sec.academic_year_id
       FROM attendance_sessions sess
       JOIN subject_allocations a ON a.id=sess.allocation_id
       JOIN course_subjects cs    ON cs.id=a.course_subject_id
       JOIN sections sec          ON sec.id=a.section_id
       WHERE sess.id=? FOR UPDATE`,
      [sessionId]
    );
    if (!session) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Attendance session not found.' });
    }

    // Faculty must own the allocation
    if (req.auth.role === 'faculty') {
      const [authRows] = await conn.execute(
        `SELECT f.id FROM faculty f
         JOIN users u ON u.identity_id=f.identity_id
         WHERE u.id=? AND f.id=(SELECT faculty_id FROM subject_allocations WHERE id=?) LIMIT 1`,
        [req.auth.id, session.allocation_id]
      );
      if (!authRows.length) {
        await conn.rollback();
        return res.status(403).json({ success: false, message: 'Forbidden.' });
      }
    }

    // Validate student IDs are distinct
    const seenIds = new Set();
    for (const rec of records) {
      const sid = Number(rec.studentId);
      if (!Number.isInteger(sid) || sid < 1) {
        await conn.rollback();
        return res.status(400).json({ success: false, message: `Invalid studentId: ${rec.studentId}` });
      }
      if (!['present', 'absent', 'late', 'excused'].includes(rec.status)) {
        await conn.rollback();
        return res.status(400).json({ success: false, message: `Invalid status for student ${sid}: ${rec.status}` });
      }
      if (seenIds.has(sid)) {
        await conn.rollback();
        return res.status(409).json({ success: false, message: `Duplicate studentId in request: ${sid}` });
      }
      seenIds.add(sid);
    }

    // Fetch existing records for this session
    const [existing] = await conn.execute(
      'SELECT student_id, status FROM attendance_records WHERE session_id=? FOR UPDATE',
      [sessionId]
    );
    const existingMap = new Map(existing.map(r => [Number(r.student_id), r.status]));

    const results = [];
    for (const rec of records) {
      const sid = Number(rec.studentId);
      const oldStatus = existingMap.get(sid);
      if (oldStatus === undefined) {
        // New record
        await conn.execute(
          'INSERT INTO attendance_records (session_id, student_id, status) VALUES (?,?,?)',
          [sessionId, sid, rec.status]
        );
        results.push({ studentId: sid, status: rec.status, action: 'inserted' });
      } else if (oldStatus !== rec.status) {
        await conn.execute(
          'UPDATE attendance_records SET status=? WHERE session_id=? AND student_id=?',
          [rec.status, sessionId, sid]
        );
        results.push({ studentId: sid, status: rec.status, action: 'updated' });
      } else {
        results.push({ studentId: sid, status: rec.status, action: 'skipped' });
      }
    }

    await conn.commit();
    await activity.record({userId:req.auth.id,performerName:req.auth.name,role:req.auth.role,module:'attendance',action:'updated',entityId:sessionId,description:'Attendance session updated in bulk.'});
    return res.json({ success: true, results });
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'Duplicate attendance record detected.' });
    }
    error(res, e);
  } finally {
    conn.release();
  }
}

// ─── correctAttendance ────────────────────────────────────────────────────────
// PATCH /attendance/correct/:recordId
// Corrects an individual attendance record and logs the correction.
async function correctAttendance(req, res) {
  if (!valid(req, res)) return;
  const pool = require('../config/db');
  const conn = await pool.getConnection();
  try {
    const recordId = Number(req.params.recordId);
    const { status: newStatus, reason } = req.body;

    if (!['present', 'absent', 'late', 'excused'].includes(newStatus)) {
      return res.status(400).json({ success: false, message: 'Invalid status value.' });
    }
    if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500) {
      return res.status(400).json({ success: false, message: 'reason must be a non-empty string (max 500 chars).' });
    }

    await conn.beginTransaction();

    // Fetch the record + session details
    const [[record]] = await conn.execute(
      `SELECT ar.id, ar.session_id, ar.student_id, ar.status AS current_status,
              sess.allocation_id
       FROM attendance_records ar
       JOIN attendance_sessions sess ON sess.id=ar.session_id
       WHERE ar.id=? FOR UPDATE`,
      [recordId]
    );
    if (!record) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Attendance record not found.' });
    }

    // Faculty must own the allocation for this session
    if (req.auth.role === 'faculty') {
      const [authRows] = await conn.execute(
        `SELECT f.id FROM faculty f
         JOIN users u ON u.identity_id=f.identity_id
         WHERE u.id=? AND f.id=(SELECT faculty_id FROM subject_allocations WHERE id=?) LIMIT 1`,
        [req.auth.id, record.allocation_id]
      );
      if (!authRows.length) {
        await conn.rollback();
        return res.status(403).json({ success: false, message: 'Forbidden.' });
      }
    }

    const oldStatus = record.current_status;

    // Update the record
    await conn.execute(
      'UPDATE attendance_records SET status=? WHERE id=?',
      [newStatus, recordId]
    );

    // Log the correction
    await conn.execute(
      `INSERT INTO attendance_corrections
         (session_id, student_id, previous_status, new_status, reason, changed_by)
       VALUES (?,?,?,?,?,?)`,
      [record.session_id, record.student_id, oldStatus, newStatus, reason.trim(), req.auth.id]
    );

    await conn.commit();
    await activity.record({userId:req.auth.id,performerName:req.auth.name,role:req.auth.role,module:'attendance',action:'updated',entityId:record.session_id,description:'Attendance record corrected.'});
    return res.json({
      success: true,
      message: 'Attendance record corrected.',
      data: { recordId, oldStatus, newStatus, reason: reason.trim() },
    });
  } catch (e) {
    await conn.rollback();
    error(res, e);
  } finally {
    conn.release();
  }
}

module.exports = { allocations, roster, list, summary, get, corrections, save, report, setStatus, getStudentAttendance, getSubjectAttendance, bulkMarkAttendance, correctAttendance };
