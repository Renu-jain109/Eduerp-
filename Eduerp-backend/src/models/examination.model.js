
const db = require('../config/db');
const crypto = require('node:crypto');

const fail = (status, message) =>
  Object.assign(new Error(message), { status });

const base = `
  FROM examinations e
  JOIN academic_years ay ON ay.id = e.academic_year_id
  JOIN courses c ON c.id = e.course_id
  JOIN semesters sm ON sm.id = e.semester_id
`;

const fields = `
  e.id, e.title, e.code, e.academic_year_id,
  e.course_id, e.semester_id, e.exam_type,
  e.status, e.created_at,
  ay.name academic_year_name,
  c.name course_name,
  sm.name semester_name
`;

function scope(auth) {
  if (auth.role === 'admin') {
    return { sql: '1=1', params: [] };
  }

  if (auth.role === 'faculty') {
    return {
      sql: `e.status NOT IN ('draft','cancelled')
        AND EXISTS (
          SELECT 1 FROM examination_schedules es
          JOIN faculty f ON f.id=es.invigilator_id
          WHERE es.examination_id=e.id
          AND f.identity_id=(
            SELECT identity_id FROM users WHERE id=?
          )
        )`,
      params: [auth.id]
    };
  }

  const id = auth.role === 'student'
    ? `st.identity_id=(SELECT identity_id FROM users WHERE id=?)`
      : null;

  if (!id) throw fail(403, 'Forbidden.');

  return {
    sql: `e.status NOT IN ('draft','cancelled')
      AND EXISTS (
        SELECT 1 FROM students st
        JOIN institutional_identities si ON si.id=st.identity_id
        WHERE ${id}
        AND st.status='active'
        AND st.enrollment_status='enrolled'
        AND si.status='active'
        AND st.academic_year_id=e.academic_year_id
        AND st.course_id=e.course_id
        AND st.semester_id=e.semester_id
      )`,
    params: [auth.id]
  };
}

function where(auth, q) {
  const v = scope(auth);
  const w = [v.sql];
  const p = [...v.params];

  for (const [key, col] of Object.entries({
    academic_year_id: 'e.academic_year_id',
    course_id: 'e.course_id',
    semester_id: 'e.semester_id',
    status: 'e.status',
    exam_type: 'e.exam_type'
  })) {
    if (q[key]) {
      w.push(`${col}=?`);
      p.push(q[key]);
    }
  }

  if (q.search) {
    w.push('(e.title LIKE ? OR e.code LIKE ? OR c.name LIKE ?)');
    p.push(...Array(3).fill('%' + q.search + '%'));
  }

  return { sql: w.join(' AND '), params: p };
}

async function list(q = {}, auth = { role: 'admin' }) {
  const f = where(auth, q);
  const page = Number(q.page) || 1;
  const limit = 10;
  const sort = {
    title: 'e.title',
    code: 'e.code',
    created_at: 'e.created_at'
  }[q.sortBy] || 'e.id';
  const order = q.sortOrder === 'asc' ? 'ASC' : 'DESC';

  const [data] = await db.execute(
    `SELECT ${fields},
      (SELECT COUNT(*) FROM examination_schedules es
       WHERE es.examination_id=e.id) schedule_count,
      (SELECT DATE_FORMAT(MIN(es.exam_date),'%Y-%m-%d')
       FROM examination_schedules es
       WHERE es.examination_id=e.id) first_date
     ${base}
     WHERE ${f.sql}
     ORDER BY ${sort} ${order},e.id DESC LIMIT ? OFFSET ?`,
    [...f.params, limit, (page - 1) * limit]
  );

  const [[r]] = await db.execute(
    `SELECT COUNT(*) total ${base} WHERE ${f.sql}`,
    f.params
  );

  return {
    data,
    pagination: {
      page,
      limit,
      total: Number(r.total),
      totalPages: Math.ceil(Number(r.total) / limit)
    }
  };
}

async function get(id, auth) {
  const f = scope(auth);

  const [[exam]] = await db.execute(
    `SELECT ${fields} ${base} WHERE e.id=? AND ${f.sql}`,
    [id, ...f.params]
  );

  if (!exam) throw fail(404, 'Examination not found.');

  const [schedules] = await db.execute(
    `SELECT es.id,es.course_subject_id,
      sub.id subject_id,sub.name subject_name,
      sub.code subject_code,
      DATE_FORMAT(es.exam_date,'%Y-%m-%d') exam_date,
      TIME_FORMAT(es.start_time,'%H:%i') start_time,
      TIME_FORMAT(es.end_time,'%H:%i') end_time,
      es.room,es.max_marks,es.passing_marks,
      es.invigilator_id,ii.full_name invigilator_name
     FROM examination_schedules es
     JOIN course_subjects cs ON cs.id=es.course_subject_id
     JOIN subjects sub ON sub.id=cs.subject_id
     LEFT JOIN faculty f ON f.id=es.invigilator_id
     LEFT JOIN institutional_identities ii ON ii.id=f.identity_id
     WHERE es.examination_id=?
     ${auth.role === 'faculty'
      ? 'AND f.identity_id=(SELECT identity_id FROM users WHERE id=?)'
      : ''}
     ORDER BY es.exam_date,es.start_time,es.id`,
    auth.role === 'faculty' ? [id, auth.id] : [id]
  );

  return { ...exam, schedules };
}

async function summary(auth) {
  const f = scope(auth);

  const [[r]] = await db.execute(
    `SELECT COUNT(*) total,
      SUM(e.status='scheduled') scheduled,
      SUM(e.status='completed') completed
     ${base} WHERE ${f.sql}`,
    f.params
  );

  return {
    total: Number(r.total),
    scheduled: Number(r.scheduled || 0),
    completed: Number(r.completed || 0)
  };
}

async function save(id, v) {
  if (v.status === 'scheduled' && !v.schedules.length) {
    throw fail(400, 'Add at least one subject schedule before publishing.');
  }

  const c = await db.getConnection();
  let locked = false;

  try {
    let previousStatus = null;

    const [[l]] = await c.query(
      "SELECT GET_LOCK('eduerp_examinations_write',10) acquired"
    );
    if (!l.acquired) {
      throw fail(503, 'Examination scheduling is busy. Try again.');
    }

    locked = true;
    await c.beginTransaction();

    if (id) {
      const [[old]] = await c.execute(
        'SELECT status FROM examinations WHERE id=? FOR UPDATE',
        [id]
      );
      if (!old) throw fail(404, 'Examination not found.');

      previousStatus = old.status;
      if (!['draft', 'scheduled'].includes(old.status)) {
        throw fail(409, 'Only draft or scheduled examinations can be edited.');
      }

      const [[cards]] = await c.execute(
        `SELECT COUNT(*) n FROM examination_admit_cards
         WHERE examination_id=? AND status='issued'`,
        [id]
      );
      if (cards.n) {
        throw fail(409, 'Revoke issued admit cards before changing the schedule.');
      }
    }

    const [[context]] = await c.execute(
      `SELECT
        DATE_FORMAT(ay.start_date,'%Y-%m-%d') start_date,
        DATE_FORMAT(ay.end_date,'%Y-%m-%d') end_date
       FROM academic_years ay
       JOIN courses co ON co.id=?
       JOIN departments d ON d.id=co.department_id
       JOIN semesters sm ON sm.id=? AND sm.course_id=co.id
       WHERE ay.id=? AND ay.status='active'
       AND co.status='active'
       AND d.status='active'
       AND sm.status='active'`,
      [v.course_id, v.semester_id, v.academic_year_id]
    );

    if (!context) {
      throw fail(400, 'Select active academic year, course and matching semester.');
    }

    const seen = new Set();

    for (const s of v.schedules) {
      if (seen.has(s.course_subject_id)) {
        throw fail(400, 'A subject may only appear once in an examination.');
      }
      seen.add(s.course_subject_id);

      if (s.exam_date < context.start_date || s.exam_date > context.end_date) {
        throw fail(400, 'Examination date must fall within the academic year.');
      }

      const [[mapping]] = await c.execute(
        `SELECT cs.id FROM course_subjects cs
         JOIN subjects s ON s.id=cs.subject_id
         WHERE cs.id=? AND cs.course_id=?
         AND cs.semester_id=?
         AND cs.status='active' AND s.status='active'`,
        [s.course_subject_id, v.course_id, v.semester_id]
      );

      if (!mapping) {
        throw fail(400, 'Select an active subject in the course curriculum.');
      }

      if (s.invigilator_id) {
        const [[f]] = await c.execute(
          `SELECT f.id FROM faculty f
           JOIN institutional_identities i ON i.id=f.identity_id
           WHERE f.id=? AND f.status='active'
           AND f.employment_status='active' AND i.status='active'`,
          [s.invigilator_id]
        );
        if (!f) throw fail(400, 'Select an eligible active invigilator.');
      }

      const [[clash]] = await c.execute(
        `SELECT es.id FROM examination_schedules es
         JOIN examinations e ON e.id=es.examination_id
         WHERE e.status NOT IN ('draft','cancelled')
         AND e.id<>?
         AND es.exam_date=?
         AND es.start_time<?
         AND es.end_time>?
         AND (
           (? IS NOT NULL AND LOWER(TRIM(es.room))=LOWER(TRIM(?)))
           OR (? IS NOT NULL AND es.invigilator_id=?)
           OR (e.academic_year_id=? AND e.course_id=? AND e.semester_id=?)
         )
         LIMIT 1`,
        [
          id || 0,
          s.exam_date,
          s.end_time,
          s.start_time,
          s.room || null,
          s.room || null,
          s.invigilator_id || null,
          s.invigilator_id || null,
          v.academic_year_id,
          v.course_id,
          v.semester_id
        ]
      );

      if (clash && v.status !== 'draft') {
        throw fail(409, 'Schedule conflicts with a room, invigilator or student cohort.');
      }
    }

    for (let i = 0; i < v.schedules.length; i++) {
      for (let j = i + 1; j < v.schedules.length; j++) {
        const a = v.schedules[i];
        const b = v.schedules[j];

        if (a.exam_date === b.exam_date
          && a.start_time < b.end_time
          && a.end_time > b.start_time) {
          throw fail(409, 'Subject schedules for this cohort cannot overlap.');
        }
      }
    }

    if (id) {
      const [marked] = await c.execute(
        `SELECT es.id,es.course_subject_id,
          es.max_marks,es.passing_marks
         FROM examination_schedules es
         WHERE es.examination_id=?
         AND EXISTS (
           SELECT 1 FROM examination_marks em
           WHERE em.schedule_id=es.id
         ) FOR UPDATE`,
        [id]
      );

      for (const existing of marked) {
        const updated = v.schedules.find(
          schedule => Number(schedule.id) === Number(existing.id)
        );

        if (!updated
          || Number(updated.course_subject_id) !== Number(existing.course_subject_id)
          || Number(updated.max_marks) !== Number(existing.max_marks)
          || Number(updated.passing_marks) !== Number(existing.passing_marks)) {
          throw fail(409, 'Subject and marking criteria cannot be changed after marks are recorded.');
        }
      }

      const [existing] = await c.execute(
        'SELECT id FROM examination_schedules WHERE examination_id=? FOR UPDATE',
        [id]
      );

      const supplied = new Set(
        v.schedules.filter(s => s.id).map(s => Number(s.id))
      );

      if (supplied.size !== v.schedules.filter(s => s.id).length
        || [...supplied].some(sid => !existing.some(x => Number(x.id) === sid))) {
        throw fail(409, 'Invalid existing schedule.');
      }

      const removed = existing.filter(
        x => !supplied.has(Number(x.id))
      );

      if (removed.length && previousStatus !== 'draft') {
        throw fail(409, 'Only draft schedules can be removed.');
      }

      for (const row of removed) {
        const [[marks]] = await c.execute(
          'SELECT COUNT(*) n FROM examination_marks WHERE schedule_id=?',
          [row.id]
        );
        if (marks.n) {
          throw fail(409, 'Schedules with recorded marks cannot be removed.');
        }
        await c.execute(
          'DELETE FROM examination_schedules WHERE id=? AND examination_id=?',
          [row.id, id]
        );
      }

      await c.execute(
        `UPDATE examinations
         SET title=?,code=?,academic_year_id=?,course_id=?,
         semester_id=?,exam_type=?,status=?
         WHERE id=?`,
        [
          v.title, v.code, v.academic_year_id, v.course_id,
          v.semester_id, v.exam_type, v.status, id
        ]
      );

      for (const s of v.schedules) {
        if (!s.id) {
          await c.execute(
            `INSERT INTO examination_schedules
             (examination_id,course_subject_id,exam_date,
              start_time,end_time,room,max_marks,passing_marks,invigilator_id)
             VALUES (?,?,?,?,?,?,?,?,?)`,
            [
              id, s.course_subject_id, s.exam_date,
              s.start_time, s.end_time, s.room || null,
              s.max_marks, s.passing_marks, s.invigilator_id || null
            ]
          );
          continue;
        }

        const [r] = await c.execute(
          `UPDATE examination_schedules
           SET course_subject_id=?,exam_date=?,start_time=?,
           end_time=?,room=?,max_marks=?,passing_marks=?,invigilator_id=?
           WHERE id=? AND examination_id=?`,
          [
            s.course_subject_id, s.exam_date, s.start_time, s.end_time,
            s.room || null, s.max_marks, s.passing_marks,
            s.invigilator_id || null, s.id, id
          ]
        );

        if (!r.affectedRows) throw fail(400, 'Invalid schedule.');
      }
    } else {
      const [r] = await c.execute(
        `INSERT INTO examinations
         (title,code,academic_year_id,course_id,semester_id,exam_type,status)
         VALUES (?,?,?,?,?,?,?)`,
        [
          v.title, v.code, v.academic_year_id,
          v.course_id, v.semester_id, v.exam_type, v.status
        ]
      );

      id = r.insertId;

      for (const s of v.schedules) {
        await c.execute(
          `INSERT INTO examination_schedules
           (examination_id,course_subject_id,exam_date,
            start_time,end_time,room,max_marks,passing_marks,invigilator_id)
           VALUES (?,?,?,?,?,?,?,?,?)`,
          [
            id, s.course_subject_id, s.exam_date,
            s.start_time, s.end_time, s.room || null,
            s.max_marks, s.passing_marks, s.invigilator_id || null
          ]
        );
      }
    }

    await c.commit();
    return id;
  } catch (e) {
    await c.rollback();
    if (e.code === 'ER_DUP_ENTRY') {
      throw fail(409, 'Examination code or subject schedule already exists.');
    }
    throw e;
  } finally {
    if (locked) {
      await c.query("SELECT RELEASE_LOCK('eduerp_examinations_write')");
    }
    c.release();
  }
}

async function cancel(id) {
  const [r] = await db.execute(
    `UPDATE examinations SET status='cancelled'
     WHERE id=? AND status IN ('draft','scheduled')
     AND NOT EXISTS (
       SELECT 1 FROM examination_admit_cards ac
       WHERE ac.examination_id=? AND ac.status='issued'
     )`,
    [id, id]
  );

  if (!r.affectedRows) {
    throw fail(409, 'Only draft or scheduled exams without issued admit cards can be cancelled.');
  }
}

async function cards(id, auth) {
  await get(id, auth);

  let sql = `
    SELECT ac.id,ac.admit_card_number,ac.status,
      st.student_id,ii.full_name
    FROM examination_admit_cards ac
    JOIN students st ON st.id=ac.student_id
    JOIN institutional_identities ii ON ii.id=st.identity_id
    WHERE ac.examination_id=?
  `;
  const p = [id];

  if (auth.role === 'student') {
    sql += ' AND st.identity_id=(SELECT identity_id FROM users WHERE id=?)';
    p.push(auth.id);
  } else if (auth.role !== 'admin') {
    throw fail(403, 'Forbidden.');
  }

  if (auth.role !== 'admin') sql += " AND ac.status='issued'";

  const [r] = await db.execute(sql + ' ORDER BY ii.full_name', p);
  return r;
}

async function issue(id) {
  const c = await db.getConnection();

  try {
    await c.beginTransaction();

    const [[e]] = await c.execute(
      "SELECT * FROM examinations WHERE id=? AND status='scheduled' FOR UPDATE",
      [id]
    );

    if (!e) {
      throw fail(409, 'Admit cards can only be issued for scheduled examinations.');
    }

    const [[n]] = await c.execute(
      'SELECT COUNT(*) n FROM examination_schedules WHERE examination_id=?',
      [id]
    );

    if (!n.n) throw fail(409, 'Add a subject schedule first.');

    const [students] = await c.execute(
      `SELECT st.id FROM students st
       JOIN institutional_identities i ON i.id=st.identity_id
       WHERE st.academic_year_id=? AND st.course_id=?
       AND st.semester_id=? AND st.status='active'
       AND st.enrollment_status='enrolled' AND i.status='active'`,
      [e.academic_year_id, e.course_id, e.semester_id]
    );

    if (!students.length) {
      throw fail(409, 'No eligible enrolled students were found for this examination.');
    }

    let issued = 0;

    for (const s of students) {
      const [r] = await c.execute(
        `INSERT INTO examination_admit_cards
         (examination_id,student_id,admit_card_number,status)
         VALUES (?,?,?,'issued')
         ON DUPLICATE KEY UPDATE id=id`,
        [id, s.id, crypto.randomBytes(16).toString('hex')]
      );

      issued += r.affectedRows === 1 ? 1 : 0;
    }

    await c.commit();
    return issued;
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

async function revoke(exam, id) {
  const [r] = await db.execute(
    `UPDATE examination_admit_cards
     SET status='revoked'
     WHERE id=? AND examination_id=? AND status='issued'`,
    [id, exam]
  );

  if (!r.affectedRows) throw fail(404, 'Issued admit card not found.');
}

async function transition(id, status) {
  const previous = {
    ongoing: 'scheduled',
    completed: 'ongoing'
  }[status];

  if (!previous) throw fail(400, 'Invalid status transition.');

  const [r] = await db.execute(
    'UPDATE examinations SET status=? WHERE id=? AND status=?',
    [status, id, previous]
  );

  if (!r.affectedRows) {
    throw fail(409, 'The examination cannot move to that status.');
  }
}

async function timetable(q, auth) {
  const f = where(auth, q);

  const [rows] = await db.execute(
    `SELECT e.code,e.title,ay.name academic_year_name,
      c.name course_name,sm.name semester_name,
      sub.name subject_name,
      DATE_FORMAT(es.exam_date,'%Y-%m-%d') exam_date,
      TIME_FORMAT(es.start_time,'%H:%i') start_time,
      TIME_FORMAT(es.end_time,'%H:%i') end_time,
      es.room
     ${base}
     JOIN examination_schedules es ON es.examination_id=e.id
     JOIN course_subjects cs ON cs.id=es.course_subject_id
     JOIN subjects sub ON sub.id=cs.subject_id
     WHERE ${f.sql}
     ${auth.role === 'faculty'
      ? 'AND es.invigilator_id IN (SELECT f.id FROM faculty f WHERE f.identity_id=(SELECT identity_id FROM users WHERE id=?))'
      : ''}
     ORDER BY es.exam_date,es.start_time,e.id`,
    auth.role === 'faculty' ? [...f.params, auth.id] : f.params
  );

  return rows;
}

async function enterMarks(scheduleId, marksArray, auth) {
  if (auth.role !== 'faculty') throw fail(403, 'Forbidden.');

  const c = await db.getConnection();

  try {
    await c.beginTransaction();

    const [[ref]] = await c.execute('SELECT examination_id FROM examination_schedules WHERE id=?', [scheduleId]);
    if (!ref) throw fail(404, 'Schedule not found.');
    // Same lock order as publishResults (examination row first), so marks cannot change while results are published.
    await c.execute('SELECT id FROM examinations WHERE id=? FOR UPDATE', [ref.examination_id]);

    const [[sched]] = await c.execute(
      `SELECT es.id,es.examination_id,es.max_marks,
        es.passing_marks,es.invigilator_id,e.status exam_status
       FROM examination_schedules es
       JOIN examinations e ON e.id=es.examination_id
       WHERE es.id=?`,
      [scheduleId]
    );

    if (!sched) throw fail(404, 'Schedule not found.');

    if (!['ongoing', 'completed'].includes(sched.exam_status)) {
      throw fail(409, 'Marks can only be entered for ongoing or completed examinations.');
    }

    const [[facultyRow]] = await c.execute(
      `SELECT f.id FROM faculty f
       WHERE f.id=? AND f.identity_id=(
         SELECT identity_id FROM users WHERE id=?
       )`,
      [sched.invigilator_id, auth.id]
    );

    if (!facultyRow) throw fail(403, 'Forbidden.');

    const results = [];

    for (const entry of marksArray) {
      if (entry.marksObtained > sched.max_marks) {
        throw fail(400, `Marks obtained (${entry.marksObtained}) exceed max marks (${sched.max_marks}).`);
      }
      if (entry.marksObtained < 0) {
        throw fail(400, 'Marks obtained cannot be negative.');
      }

      const [[card]] = await c.execute(
        `SELECT id FROM examination_admit_cards
         WHERE examination_id=? AND student_id=?
         AND status='issued'`,
        [sched.examination_id, entry.studentId]
      );

      if (!card) {
        throw fail(400, `Student ${entry.studentId} does not have an issued admit card for this examination.`);
      }

      let [[result]] = await c.execute(
        `SELECT id FROM examination_results
         WHERE examination_id=? AND student_id=?`,
        [sched.examination_id, entry.studentId]
      );

      if (!result) {
        const [r] = await c.execute(
          `INSERT INTO examination_results
           (examination_id,student_id,status)
           VALUES (?,?,'draft')`,
          [sched.examination_id, entry.studentId]
        );
        result = { id: r.insertId };
      }

      const isAbsent = entry.attendanceStatus === 'absent' ? 1 : 0;

      const [[existing]] = await c.execute(
        `SELECT id,locked_at,approved_at FROM examination_marks
         WHERE result_id=? AND schedule_id=? FOR UPDATE`,
        [result.id, scheduleId]
      );

      // Approved marks change only through correctMark, which needs a reason and keeps a correction record.
      if (existing && (existing.locked_at || existing.approved_at)) {
        throw fail(409, `Marks for student ${entry.studentId} are approved and locked. Ask the administrator for a correction.`);
      }

      if (existing) {
        await c.execute(
          `UPDATE examination_marks
           SET marks_obtained=?,attendance_status=?,remarks=?,
           is_absent=?,entered_by=?,entered_at=NOW()
           WHERE id=?`,
          [
            entry.marksObtained,
            entry.attendanceStatus,
            entry.remarks || null,
            isAbsent,
            facultyRow.id,
            existing.id
          ]
        );
        results.push({ studentId: entry.studentId, action: 'updated' });
      } else {
        await c.execute(
          `INSERT INTO examination_marks
           (result_id,schedule_id,marks_obtained,
            attendance_status,remarks,is_absent,entered_by,entered_at)
           VALUES (?,?,?,?,?,?,?,NOW())`,
          [
            result.id,
            scheduleId,
            entry.marksObtained,
            entry.attendanceStatus,
            entry.remarks || null,
            isAbsent,
            facultyRow.id
          ]
        );
        results.push({ studentId: entry.studentId, action: 'inserted' });
      }
    }

    await c.commit();
    return results;
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

async function bulkEnterMarks(scheduleId, marksArray, auth) {
  if (marksArray.length > 500) {
    throw fail(400, 'Bulk marks entry is limited to 500 students at a time.');
  }
  return enterMarks(scheduleId, marksArray, auth);
}

async function approveMarks(scheduleId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');

  // Same lock order as enterMarks and publishResults: the examination row first, then marks.
  // This serialises approval with marks entry, so an approval cannot interleave with a half-saved batch.
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [[sched]] = await c.execute(
      'SELECT id,examination_id FROM examination_schedules WHERE id=?',
      [scheduleId]
    );

    if (!sched) throw fail(404, 'Schedule not found.');
    await c.execute('SELECT id FROM examinations WHERE id=? FOR UPDATE', [sched.examination_id]);

    const [[pending]] = await c.execute(
      `SELECT COUNT(*) n FROM examination_marks
       WHERE schedule_id=? AND approved_at IS NULL`,
      [scheduleId]
    );

    if (!Number(pending.n)) { await c.commit(); return { alreadyApproved: true }; }

    const [r] = await c.execute(
      `UPDATE examination_marks
       SET approved_by=?,approved_at=NOW(),locked_at=NOW()
       WHERE schedule_id=? AND approved_at IS NULL`,
      [auth.id, scheduleId]
    );

    await c.commit();
    return { approved: r.affectedRows };
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

async function publishResults(examinationId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');

  const c = await db.getConnection();

  try {
    await c.beginTransaction();

    const [[exam]] = await c.execute(
      'SELECT id,status FROM examinations WHERE id=? FOR UPDATE',
      [examinationId]
    );

    if (!exam) throw fail(404, 'Examination not found.');

    if (exam.status !== 'completed') {
      throw fail(409, 'Only completed examinations can be published.');
    }

    const [[pending]] = await c.execute(
      `SELECT COUNT(*) AS n FROM examination_marks m
       JOIN examination_results r ON r.id=m.result_id
       WHERE r.examination_id=? AND m.approved_at IS NULL`,
      [examinationId]
    );
    if (Number(pending.n) > 0) {
      throw fail(409, 'Approve all entered examination marks before publishing results.');
    }

    const [r] = await c.execute(
      `UPDATE examination_results
       SET status='published',published_at=NOW()
       WHERE examination_id=? AND status='draft'`,
      [examinationId]
    );

    await c.execute(
      "UPDATE examinations SET status='published' WHERE id=?",
      [examinationId]
    );

    await c.commit();
    return { published: r.affectedRows };
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

async function correctMark(markId, { marksObtained, attendanceStatus, reason }, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');

  const c = await db.getConnection();

  try {
    await c.beginTransaction();

    const [[existing]] = await c.execute(
      `SELECT id,marks_obtained,attendance_status,locked_at
       FROM examination_marks WHERE id=? FOR UPDATE`,
      [markId]
    );

    if (!existing) throw fail(404, 'Mark not found.');

    await c.execute(
      `INSERT INTO examination_marks_corrections
       (marks_id,changed_by,old_marks,new_marks,
        old_attendance_status,new_attendance_status,reason)
       VALUES (?,?,?,?,?,?,?)`,
      [
        markId, auth.id,
        existing.marks_obtained, marksObtained,
        existing.attendance_status, attendanceStatus, reason
      ]
    );

    const isAbsent = attendanceStatus === 'absent' ? 1 : 0;

    await c.execute(
      `UPDATE examination_marks
       SET marks_obtained=?,attendance_status=?,is_absent=?
       WHERE id=?`,
      [marksObtained, attendanceStatus, isAbsent, markId]
    );

    await c.commit();
    return { corrected: true };
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

// Corrected examination eligibility query.
async function computeEligibility(examinationId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');

  const [[exam]] = await db.execute(
    `SELECT id,academic_year_id,semester_id
     FROM examinations WHERE id=?`,
    [examinationId]
  );

  if (!exam) throw fail(404, 'Examination not found.');

  const [cards] = await db.execute(
    `SELECT student_id FROM examination_admit_cards
     WHERE examination_id=? AND status='issued'`,
    [examinationId]
  );

  const [schedules] = await db.execute(
    `SELECT id,course_subject_id FROM examination_schedules
     WHERE examination_id=?`,
    [examinationId]
  );

  let processed = 0;
  let eligible = 0;
  let ineligible = 0;

  for (const card of cards) {
    for (const sched of schedules) {

      const [[att]] = await db.execute(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(ar.status='present'),0) AS attended
         FROM attendance_sessions s
         JOIN attendance_records ar ON ar.session_id=s.id
         JOIN subject_allocations sa ON sa.id=s.allocation_id
         JOIN course_subjects cs ON cs.id=sa.course_subject_id
         JOIN academic_years ay ON ay.id=?
         WHERE cs.id=?
           AND cs.semester_id=?
           AND s.session_date BETWEEN ay.start_date AND ay.end_date
           AND ar.student_id=?`,
        [
          exam.academic_year_id,
          sched.course_subject_id,
          exam.semester_id,
          card.student_id
        ]
      );

      const total = Number(att.total);
      const attended = Number(att.attended);

      const isEligible =
        total === 0 || attended / total >= 0.75 ? 1 : 0;

      const reason =
        total > 0 && !isEligible
          ? `Attendance ${Math.round(attended / total * 100)}% below required 75%`
          : null;

      await db.execute(
        `INSERT INTO examination_eligibility
         (examination_id,student_id,schedule_id,eligible,reason)
         VALUES (?,?,?,?,?)
         ON DUPLICATE KEY UPDATE
           eligible=VALUES(eligible),
           reason=VALUES(reason)`,
        [
          examinationId,
          card.student_id,
          sched.id,
          isEligible,
          reason
        ]
      );

      processed++;

      if (isEligible) eligible++;
      else ineligible++;
    }
  }

  return { processed, eligible, ineligible };
}

async function getEligibility(examinationId, auth) {
  if (!['admin', 'faculty'].includes(auth.role)) {
    throw fail(403, 'Forbidden.');
  }

  const [rows] = await db.execute(
    `SELECT ee.id,ee.student_id,
      ii.full_name student_name,
      sub.name subject_name,
      ee.eligible,ee.reason,
      ee.overridden_by,ee.overridden_at
     FROM examination_eligibility ee
     JOIN students st ON st.id=ee.student_id
     JOIN institutional_identities ii ON ii.id=st.identity_id
     JOIN examination_schedules es ON es.id=ee.schedule_id
     JOIN course_subjects cs ON cs.id=es.course_subject_id
     JOIN subjects sub ON sub.id=cs.subject_id
     WHERE ee.examination_id=?
     ORDER BY ii.full_name,sub.name`,
    [examinationId]
  );

  return rows;
}

async function overrideEligibility(eligibilityId, reason, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');

  const [r] = await db.execute(
    `UPDATE examination_eligibility
     SET eligible=1,overridden_by=?,overridden_at=NOW(),reason=?
     WHERE id=?`,
    [auth.id, reason, eligibilityId]
  );

  if (!r.affectedRows) {
    throw fail(404, 'Eligibility record not found.');
  }

  return { overridden: true };
}

async function getStudentResults(studentId, auth) {
  if (auth.role === 'student') {
    // A student always gets their own results. The route used to pass the user id as a student id, which failed.
    const [[match]] = await db.execute(
      `SELECT st.id FROM students st
       JOIN institutional_identities ii ON ii.id=st.identity_id
       WHERE ii.id=(SELECT identity_id FROM users WHERE id=?)
       ORDER BY (st.status='active') DESC, st.id DESC LIMIT 1`,
      [auth.id]
    );

    if (!match) throw fail(403, 'Forbidden.');
    studentId = match.id;
  } else if (!['admin', 'faculty'].includes(auth.role)) {
    throw fail(403, 'Forbidden.');
  }

  const [rows] = await db.execute(
    `SELECT er.id result_id,
      e.title exam_title,e.code exam_code,
      sub.name subject_name,
      em.marks_obtained,es.max_marks,es.passing_marks,
      em.attendance_status,
      (em.marks_obtained>=es.passing_marks
       AND em.attendance_status='present') AS passed
     FROM examination_results er
     JOIN examinations e ON e.id=er.examination_id
     JOIN examination_marks em ON em.result_id=er.id
     JOIN examination_schedules es ON es.id=em.schedule_id
     JOIN course_subjects csu ON csu.id=es.course_subject_id
     JOIN subjects sub ON sub.id=csu.subject_id
     WHERE er.student_id=? AND er.status='published'
     ORDER BY e.id,sub.name`,
    [studentId]
  );

  return rows;
}

async function getResultsReport(examinationId, auth) {
  if (!['admin', 'faculty'].includes(auth.role)) {
    throw fail(403, 'Forbidden.');
  }

  const [rows] = await db.execute(
    `SELECT er.student_id,
      ii.full_name student_name,
      st.student_id enrollment_no,
      sub.name subject_name,
      em.marks_obtained,es.max_marks,es.passing_marks,
      (em.marks_obtained>=es.passing_marks
       AND em.attendance_status='present') AS passed
     FROM examination_results er
     JOIN students st ON st.id=er.student_id
     JOIN institutional_identities ii ON ii.id=st.identity_id
     JOIN examination_marks em ON em.result_id=er.id
     JOIN examination_schedules es ON es.id=em.schedule_id
     JOIN course_subjects csu ON csu.id=es.course_subject_id
     JOIN subjects sub ON sub.id=csu.subject_id
     WHERE er.examination_id=?
     ORDER BY ii.full_name,sub.name`,
    [examinationId]
  );

  const byStudent = {};

  for (const row of rows) {
    const key = row.student_id;

    if (!byStudent[key]) {
      byStudent[key] = {
        student_id: row.student_id,
        student_name: row.student_name,
        enrollment_no: row.enrollment_no,
        subjects: [],
        total_obtained: 0,
        total_max: 0,
        overall_pass: true
      };
    }

    const passed = Boolean(row.passed);

    byStudent[key].subjects.push({
      subject_name: row.subject_name,
      marks_obtained: row.marks_obtained,
      max_marks: row.max_marks,
      passing_marks: row.passing_marks,
      passed
    });

    byStudent[key].total_obtained += Number(row.marks_obtained) || 0;
    byStudent[key].total_max += Number(row.max_marks) || 0;

    if (!passed) byStudent[key].overall_pass = false;
  }

  return Object.values(byStudent);
}

async function createSupplementary(parentExamId, subjectScheduleIds, body, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');

  const c = await db.getConnection();

  try {
    await c.beginTransaction();

    const [[parent]] = await c.execute(
      `SELECT id,academic_year_id,course_id,semester_id
       FROM examinations WHERE id=? FOR UPDATE`,
      [parentExamId]
    );

    if (!parent) throw fail(404, 'Parent examination not found.');

    for (const sid of subjectScheduleIds) {
      const [[sched]] = await c.execute(
        `SELECT id FROM examination_schedules
         WHERE id=? AND examination_id=?`,
        [sid, parentExamId]
      );

      if (!sched) {
        throw fail(400, `Schedule ${sid} does not belong to the parent examination.`);
      }
    }

    const [r] = await c.execute(
      `INSERT INTO examinations
       (title,code,academic_year_id,course_id,semester_id,
        exam_type,status,parent_examination_id,linked_schedules)
       VALUES (?,?,?,?,?,'supplementary','draft',?,?)`,
      [
        body.title,
        body.code,
        parent.academic_year_id,
        parent.course_id,
        parent.semester_id,
        parentExamId,
        JSON.stringify(subjectScheduleIds)
      ]
    );

    const newExamId = r.insertId;
    let eligibleStudents = 0;

    for (const sid of subjectScheduleIds) {
      const [[sched]] = await c.execute(
        `SELECT es.id,es.passing_marks
         FROM examination_schedules es WHERE es.id=?`,
        [sid]
      );

      const [failed] = await c.execute(
        `SELECT DISTINCT er.student_id
         FROM examination_results er
         JOIN examination_marks em ON em.result_id=er.id
         JOIN examination_admit_cards ac
           ON ac.examination_id=er.examination_id
           AND ac.student_id=er.student_id
         WHERE er.examination_id=?
         AND em.schedule_id=?
         AND (em.marks_obtained<? OR em.attendance_status='absent')
         AND ac.status='issued'`,
        [parentExamId, sid, sched.passing_marks]
      );

      for (const f of failed) {
        await c.execute(
          `INSERT INTO examination_eligibility
           (examination_id,student_id,schedule_id,eligible)
           VALUES (?,?,?,1)
           ON DUPLICATE KEY UPDATE eligible=1`,
          [newExamId, f.student_id, sid]
        );
        eligibleStudents++;
      }
    }

    await c.commit();
    return { examinationId: newExamId, eligibleStudents };
  } catch (e) {
    await c.rollback();

    if (e.code === 'ER_DUP_ENTRY') {
      throw fail(409, 'Examination code already exists.');
    }
    throw e;
  } finally {
    c.release();
  }
}

module.exports = {
  list,
  get,
  summary,
  save,
  cancel,
  cards,
  issue,
  revoke,
  transition,
  timetable,
  enterMarks,
  bulkEnterMarks,
  approveMarks,
  publishResults,
  correctMark,
  computeEligibility,
  getEligibility,
  overrideEligibility,
  getStudentResults,
  getResultsReport,
  createSupplementary
};
  
