const db = require('../config/db');
const ActivityLog = require('./activityLog.model');

const fail = (status, message) => Object.assign(new Error(message), { status });

function validateDates(startDate, endDate, isAllDay, startTime, endTime) {
  if (!startDate || !endDate) throw fail(400, 'Start date and end date are required.');
  if (endDate < startDate) throw fail(400, 'End date cannot precede start date.');
  if (!isAllDay && startDate === endDate && startTime && endTime && endTime <= startTime) {
    throw fail(400, 'End time must be after start time.');
  }
}

async function validateRelationships(conn, { academic_year_id, department_id, course_id, semester_id, section_id, category, start_date, end_date }) {
  const [[ay]] = await conn.execute("SELECT id, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date FROM academic_years WHERE id = ?", [academic_year_id]);
  if (!ay) throw fail(400, 'Invalid academic year.');
  // Milestones and examination periods mark the academic year itself, so they must sit inside it.
  if (['milestone', 'examination'].includes(category) && start_date && end_date && (String(start_date) < ay.start_date || String(end_date) > ay.end_date)) {
    throw fail(400, `${category === 'milestone' ? 'Milestone' : 'Examination'} dates must fall inside the academic year (${ay.start_date} to ${ay.end_date}).`);
  }
  if (department_id) {
    const [[d]] = await conn.execute('SELECT id FROM departments WHERE id = ?', [department_id]);
    if (!d) throw fail(400, 'Invalid department.');
  }
  if (course_id) {
    const [[c]] = await conn.execute('SELECT id, department_id FROM courses WHERE id = ?', [course_id]);
    if (!c) throw fail(400, 'Invalid course.');
    if (department_id && Number(c.department_id) !== Number(department_id)) {
      throw fail(400, 'Course does not belong to the selected department.');
    }
  }
  if (semester_id) {
    const [[s]] = await conn.execute('SELECT id, course_id FROM semesters WHERE id = ?', [semester_id]);
    if (!s) throw fail(400, 'Invalid semester.');
    if (course_id && Number(s.course_id) !== Number(course_id)) {
      throw fail(400, 'Semester does not belong to the selected course.');
    }
  }
  if (section_id) {
    const [[sec]] = await conn.execute('SELECT id, course_id FROM sections WHERE id = ?', [section_id]);
    if (!sec) throw fail(400, 'Invalid section.');
    if (course_id && Number(sec.course_id) !== Number(course_id)) {
      throw fail(400, 'Section does not belong to the selected course.');
    }
  }
}

async function list(filters = {}) {
  const where = [];
  const params = [];
  if (filters.academic_year_id) { where.push('e.academic_year_id = ?'); params.push(Number(filters.academic_year_id)); }
  if (filters.category) { where.push('e.category = ?'); params.push(filters.category); }
  if (filters.status) { where.push('e.status = ?'); params.push(filters.status); }
  else { where.push("e.status != 'archived'"); }
  if (filters.audience) { where.push('e.audience = ?'); params.push(filters.audience); }
  if (Array.isArray(filters.audiences) && filters.audiences.length) {
    where.push(`e.audience IN (${filters.audiences.map(() => '?').join(',')})`);
    params.push(...filters.audiences);
  }
  if (filters.department_id) { where.push('e.department_id = ?'); params.push(Number(filters.department_id)); }
  if (filters.course_id) { where.push('e.course_id = ?'); params.push(Number(filters.course_id)); }
  if (filters.semester_id) { where.push('e.semester_id = ?'); params.push(Number(filters.semester_id)); }
  if (filters.section_id) { where.push('e.section_id = ?'); params.push(Number(filters.section_id)); }
  if (filters.start_date) { where.push('e.end_date >= ?'); params.push(filters.start_date); }
  if (filters.end_date) { where.push('e.start_date <= ?'); params.push(filters.end_date); }
  if (filters.search) {
    where.push('(e.title LIKE ? OR e.description LIKE ?)');
    const q = `%${filters.search}%`;
    params.push(q, q);
  }

  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const page = Math.max(1, Number(filters.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(filters.limit) || 20));
  const offset = (page - 1) * limit;

  const [data] = await db.execute(
    `SELECT e.id, e.academic_year_id, ay.name AS academic_year_name, e.title, e.category, e.description,
            DATE_FORMAT(e.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(e.end_date, '%Y-%m-%d') AS end_date,
            e.start_time, e.end_time, e.is_all_day, e.is_holiday, e.audience,
            e.department_id, e.course_id, e.semester_id, e.section_id,
            e.venue, e.meeting_link, e.status, e.created_by, e.updated_by,
            e.published_at, e.cancelled_at, e.archived_at, e.created_at, e.updated_at
     FROM academic_calendar_events e
     JOIN academic_years ay ON ay.id = e.academic_year_id
     ${clause}
     ORDER BY e.start_date ASC, e.id ASC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  const [[{ total }]] = await db.execute(
    `SELECT COUNT(*) AS total FROM academic_calendar_events e ${clause}`,
    params
  );

  return {
    data,
    pagination: { page, limit, total: Number(total), totalPages: Math.ceil(Number(total) / limit) || 0 }
  };
}

async function getById(id, auth) {
  const [[row]] = await db.execute(
    `SELECT e.id, e.academic_year_id, ay.name AS academic_year_name, e.title, e.category, e.description,
            DATE_FORMAT(e.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(e.end_date, '%Y-%m-%d') AS end_date,
            e.start_time, e.end_time, e.is_all_day, e.is_holiday, e.audience,
            e.department_id, e.course_id, e.semester_id, e.section_id,
            e.venue, e.meeting_link, e.status, e.created_by, e.updated_by,
            e.published_at, e.cancelled_at, e.archived_at, e.created_at, e.updated_at
     FROM academic_calendar_events e
     JOIN academic_years ay ON ay.id = e.academic_year_id
     WHERE e.id = ?`,
    [id]
  );
  if (!row) throw fail(404, 'Calendar event not found.');
  if (auth && auth.role !== 'admin') {
    if (row.status !== 'published') throw fail(403, 'Access denied.');
    if (auth.role === 'student' && !['all', 'students'].includes(row.audience)) throw fail(403, 'Access denied.');
    if (auth.role === 'faculty' && !['all', 'faculty'].includes(row.audience)) throw fail(403, 'Access denied.');
  }
  return row;
}

async function create(input, actor) {
  validateDates(input.start_date, input.end_date, input.is_all_day !== false, input.start_time, input.end_time);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await validateRelationships(conn, input);

    const [[dup]] = await conn.execute(
      `SELECT id FROM academic_calendar_events
       WHERE academic_year_id = ? AND title = ? AND start_date = ? AND end_date = ? AND status != 'archived'
       LIMIT 1 FOR UPDATE`,
      [input.academic_year_id, input.title.trim(), input.start_date, input.end_date]
    );
    if (dup) throw fail(409, 'An identical calendar event already exists for these dates.');

    const status = ['draft', 'published'].includes(input.status) ? input.status : 'draft';
    const [res] = await conn.execute(
      `INSERT INTO academic_calendar_events
       (academic_year_id, title, category, description, start_date, end_date, start_time, end_time,
        is_all_day, is_holiday, audience, department_id, course_id, semester_id, section_id,
        venue, meeting_link, status, created_by, published_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        input.academic_year_id,
        input.title.trim(),
        input.category || 'academic',
        input.description || null,
        input.start_date,
        input.end_date,
        input.start_time || null,
        input.end_time || null,
        input.is_all_day === false ? 0 : 1,
        input.is_holiday ? 1 : 0,
        input.audience || 'all',
        input.department_id || null,
        input.course_id || null,
        input.semester_id || null,
        input.section_id || null,
        input.venue || null,
        input.meeting_link || null,
        status,
        actor.id,
        status === 'published' ? new Date() : null
      ]
    );

    await ActivityLog.recordInTransaction(conn, {
      userId: actor.id,
      performerName: actor.name,
      role: actor.role,
      module: 'academic_calendar',
      action: 'created',
      entityId: res.insertId,
      entityLabel: input.title.trim(),
      description: `Calendar event "${input.title.trim()}" created.`
    });

    await conn.commit();
    return getById(res.insertId, actor);
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function update(id, input, actor) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[existing]] = await conn.execute('SELECT * FROM academic_calendar_events WHERE id = ? FOR UPDATE', [id]);
    if (!existing) throw fail(404, 'Calendar event not found.');
    if (existing.status === 'archived') throw fail(409, 'Restore an archived event before editing.');

    const merged = {
      academic_year_id: input.academic_year_id ?? existing.academic_year_id,
      category: input.category ?? existing.category,
      department_id: input.department_id !== undefined ? input.department_id : existing.department_id,
      course_id: input.course_id !== undefined ? input.course_id : existing.course_id,
      semester_id: input.semester_id !== undefined ? input.semester_id : existing.semester_id,
      section_id: input.section_id !== undefined ? input.section_id : existing.section_id,
      start_date: input.start_date ?? existing.start_date.toISOString?.().slice(0, 10) ?? String(existing.start_date).slice(0, 10),
      end_date: input.end_date ?? existing.end_date.toISOString?.().slice(0, 10) ?? String(existing.end_date).slice(0, 10),
      is_all_day: input.is_all_day !== undefined ? input.is_all_day : Boolean(existing.is_all_day),
      start_time: input.start_time !== undefined ? input.start_time : existing.start_time,
      end_time: input.end_time !== undefined ? input.end_time : existing.end_time
    };
    validateDates(merged.start_date, merged.end_date, merged.is_all_day, merged.start_time, merged.end_time);
    await validateRelationships(conn, merged);

    await conn.execute(
      `UPDATE academic_calendar_events
       SET academic_year_id=?, title=?, category=?, description=?, start_date=?, end_date=?,
           start_time=?, end_time=?, is_all_day=?, is_holiday=?, audience=?,
           department_id=?, course_id=?, semester_id=?, section_id=?, venue=?, meeting_link=?, updated_by=?
       WHERE id=?`,
      [
        merged.academic_year_id,
        (input.title ?? existing.title).trim(),
        input.category ?? existing.category,
        input.description !== undefined ? input.description : existing.description,
        merged.start_date,
        merged.end_date,
        merged.start_time || null,
        merged.end_time || null,
        merged.is_all_day ? 1 : 0,
        input.is_holiday !== undefined ? (input.is_holiday ? 1 : 0) : existing.is_holiday,
        input.audience ?? existing.audience,
        merged.department_id || null,
        merged.course_id || null,
        merged.semester_id || null,
        merged.section_id || null,
        input.venue !== undefined ? input.venue : existing.venue,
        input.meeting_link !== undefined ? input.meeting_link : existing.meeting_link,
        actor.id,
        id
      ]
    );

    await ActivityLog.recordInTransaction(conn, {
      userId: actor.id,
      performerName: actor.name,
      role: actor.role,
      module: 'academic_calendar',
      action: 'updated',
      entityId: id,
      entityLabel: (input.title ?? existing.title).trim(),
      description: `Calendar event "${(input.title ?? existing.title).trim()}" updated.`
    });

    await conn.commit();
    return getById(id, actor);
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function transitionStatus(id, targetStatus, actor) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[existing]] = await conn.execute('SELECT id, title, status FROM academic_calendar_events WHERE id = ? FOR UPDATE', [id]);
    if (!existing) throw fail(404, 'Calendar event not found.');

    if (targetStatus === 'published' && existing.status === 'archived') throw fail(409, 'Restore archived event to draft before publishing.');
    if (targetStatus === 'draft' && !['archived', 'cancelled'].includes(existing.status)) throw fail(409, 'Only archived or cancelled events can be restored to draft.');

    const extraCol = targetStatus === 'published' ? ', published_at = NOW()' : targetStatus === 'cancelled' ? ', cancelled_at = NOW()' : targetStatus === 'archived' ? ', archived_at = NOW()' : '';
    await conn.execute(`UPDATE academic_calendar_events SET status = ?, updated_by = ?${extraCol} WHERE id = ?`, [targetStatus, actor.id, id]);

    await ActivityLog.recordInTransaction(conn, {
      userId: actor.id,
      performerName: actor.name,
      role: actor.role,
      module: 'academic_calendar',
      action: targetStatus === 'draft' ? 'restored' : targetStatus,
      entityId: id,
      entityLabel: existing.title,
      description: `Calendar event "${existing.title}" ${targetStatus === 'draft' ? 'restored to draft' : targetStatus}.`
    });

    await conn.commit();
    return getById(id, actor);
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function remove(id, actor) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[existing]] = await conn.execute('SELECT id, title, status FROM academic_calendar_events WHERE id = ? FOR UPDATE', [id]);
    if (!existing) throw fail(404, 'Calendar event not found.');
    if (existing.status !== 'draft') throw fail(409, 'Only draft events can be deleted. Archive published or cancelled events instead.');

    await conn.execute('DELETE FROM academic_calendar_events WHERE id = ?', [id]);
    await ActivityLog.recordInTransaction(conn, {
      userId: actor.id,
      performerName: actor.name,
      role: actor.role,
      module: 'academic_calendar',
      action: 'deleted',
      entityId: id,
      entityLabel: existing.title,
      description: `Draft calendar event "${existing.title}" deleted.`
    });
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Events a student may see: published (or published and later cancelled, shown struck through), audience all/students,
 * in the student's own academic year, and targeted at nobody narrower than the student's department, program,
 * semester and section. Events have no batch field, so batch cannot narrow them.
 * The academic year always comes from the student's enrollment; a client-supplied academic_year_id is ignored.
 */
async function visibleForStudent(auth, filters = {}) {
  const [[student]] = await db.execute(
    `SELECT st.id, st.department_id, st.course_id, st.semester_id, st.section_id, st.academic_year_id
     FROM students st
     JOIN users u ON u.identity_id = st.identity_id
     WHERE u.id = ? AND st.status = 'active'
     LIMIT 1`,
    [auth.id]
  );
  if (!student) throw fail(404, 'Active student profile not found.');

  const where = [
    "(e.status = 'published' OR (e.status = 'cancelled' AND e.published_at IS NOT NULL))",
    "e.audience IN ('all', 'students')",
    'e.academic_year_id = ?',
    '(e.department_id IS NULL OR e.department_id = ?)',
    '(e.course_id IS NULL OR e.course_id = ?)',
    '(e.semester_id IS NULL OR e.semester_id = ?)',
    '(e.section_id IS NULL OR e.section_id = ?)'
  ];
  const params = [student.academic_year_id || 0, student.department_id || 0, student.course_id || 0, student.semester_id || 0, student.section_id || 0];

  if (filters.start_date) { where.push('e.end_date >= ?'); params.push(filters.start_date); }
  if (filters.end_date) { where.push('e.start_date <= ?'); params.push(filters.end_date); }

  const [rows] = await db.execute(
    `SELECT e.id, e.academic_year_id, ay.name AS academic_year_name, e.title, e.category, e.description,
            DATE_FORMAT(e.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(e.end_date, '%Y-%m-%d') AS end_date,
            e.start_time, e.end_time, e.is_all_day, e.is_holiday, e.venue, e.meeting_link, e.status
     FROM academic_calendar_events e
     JOIN academic_years ay ON ay.id = e.academic_year_id
     WHERE ${where.join(' AND ')}
     ORDER BY e.start_date ASC, e.id ASC`,
    params
  );
  return rows;
}

async function upcoming(auth, limit = 10) {
  const cap = Math.min(50, Math.max(1, Number(limit) || 10));
  if (auth.role === 'student') {
    // Local calendar day (the institution's clock), not the UTC day, which is still "yesterday" until 05:30 IST.
    const rows = await visibleForStudent(auth, { start_date: require('./attendanceRules').today() });
    return rows.filter((r) => r.status === 'published').slice(0, cap);
  }
  const audienceFilter = auth.role === 'faculty' ? "AND e.audience IN ('all', 'faculty')" : '';
  const [rows] = await db.execute(
    `SELECT e.id, e.academic_year_id, ay.name AS academic_year_name, e.title, e.category,
            DATE_FORMAT(e.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(e.end_date, '%Y-%m-%d') AS end_date,
            e.is_all_day, e.is_holiday, e.audience, e.venue, e.status
     FROM academic_calendar_events e
     JOIN academic_years ay ON ay.id = e.academic_year_id
     WHERE e.status = 'published' AND e.end_date >= CURDATE() ${audienceFilter}
     ORDER BY e.start_date ASC, e.id ASC
     LIMIT ?`,
    [cap]
  );
  return rows;
}
async function milestones(academicYearId) {
  const [[year]] = await db.execute('SELECT id, name, start_date, end_date FROM academic_years WHERE id = ?', [academicYearId]);
  if (!year) throw fail(404, 'Academic year not found.');
  const [events] = await db.execute(
    `SELECT id, title, category, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date, status
     FROM academic_calendar_events
     WHERE academic_year_id = ? AND category = 'milestone' AND status = 'published'
     ORDER BY start_date ASC`,
    [academicYearId]
  );
  return { academic_year: year, milestones: events };
}

module.exports = {
  list,
  getById,
  create,
  update,
  publish: (id, actor) => transitionStatus(id, 'published', actor),
  cancel: (id, actor) => transitionStatus(id, 'cancelled', actor),
  archive: (id, actor) => transitionStatus(id, 'archived', actor),
  restore: (id, actor) => transitionStatus(id, 'draft', actor),
  remove,
  visibleForStudent,
  upcoming,
  milestones
};
