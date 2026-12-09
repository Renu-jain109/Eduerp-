const db = require('../config/db');
const { fail, transaction, ready } = require('./academicTransaction');
const Activity = require('./activityLog.model');

const header = `SELECT v.*, c.name AS course_name, c.total_semesters, y.name AS academic_year
  FROM curriculum_versions v JOIN courses c ON c.id=v.course_id
  JOIN academic_years y ON y.id=v.academic_year_id`;
const catalog = `SELECT cs.id AS mapping_id, cs.semester_id, cs.course_id, cs.is_elective,
    cs.status AS mapping_status, s.status AS subject_status, sm.status AS semester_status,
    sm.course_id AS semester_course_id, sm.semester_number, sm.name AS semester_name,
    s.name AS subject_name, s.code AS subject_code, s.subject_type, s.credits
  FROM course_subjects cs JOIN subjects s ON s.id=cs.subject_id JOIN semesters sm ON sm.id=cs.semester_id`;

async function list(query) {
  const clauses = [], params = [];
  for (const key of ['course_id', 'academic_year_id', 'status']) {
    if (query[key]) { clauses.push('v.' + key + '=?'); params.push(query[key]); }
  }
  if (query.semester_id) {
    clauses.push(`EXISTS (SELECT 1 FROM curriculum_version_subjects item JOIN course_subjects cs ON cs.id=item.mapping_id
      WHERE item.curriculum_id=v.id AND cs.semester_id=?)`);
    params.push(query.semester_id);
  }
  if (query.search) {
    clauses.push('(v.title LIKE ? OR c.name LIKE ?)');
    params.push('%' + query.search + '%', '%' + query.search + '%');
  }
  const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
  const page = query.page || 1;
  const order = { title: 'v.title ASC', program: 'c.name ASC', recent: 'v.updated_at DESC' }[query.sort || 'recent'];
  const [data] = await db.execute(header + where + ' ORDER BY ' + order + ', v.id DESC LIMIT 10 OFFSET ?', [...params, (page - 1) * 10]);
  if (data.length) {
    const ids = data.map(row => row.id);
    const [terms] = await db.execute(`SELECT curriculum_id,semester_number,semester_name,COUNT(*) AS subjects
      FROM curriculum_version_subjects WHERE curriculum_id IN (${ids.map(() => '?').join(',')})
      GROUP BY curriculum_id,semester_number,semester_name ORDER BY semester_number`, ids);
    for (const row of data) row.terms = terms.filter(term => String(term.curriculum_id) === String(row.id));
  }
  const [[totals]] = await db.execute(`SELECT COUNT(*) total, SUM(v.status='draft') draft,
      SUM(v.status='published') published, SUM(v.status='archived') archived
    FROM curriculum_versions v JOIN courses c ON c.id=v.course_id` + where, params);
  const summary = Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, Number(value)]));
  return { data, summary, pagination: { page, total: summary.total, totalPages: Math.ceil(summary.total / 10) } };
}

async function get(id, executor = db) {
  const [[version]] = await executor.execute(header + ' WHERE v.id=?', [id]);
  if (!version) throw fail(404, 'Curriculum version not found.');
  const [subjects] = await executor.execute(`SELECT vs.*, cs.semester_id, eg.code AS group_code
    FROM curriculum_version_subjects vs JOIN course_subjects cs ON cs.id=vs.mapping_id
    LEFT JOIN curriculum_elective_groups eg ON eg.id=vs.elective_group_id
    WHERE vs.curriculum_id=? ORDER BY vs.semester_number, vs.subject_name`, [id]);
  const [groups] = await executor.execute('SELECT * FROM curriculum_elective_groups WHERE curriculum_id=? ORDER BY code', [id]);
  const [prerequisites] = await executor.execute(`SELECT mapping_id, prerequisite_mapping_id FROM curriculum_prerequisites
    WHERE curriculum_id=? ORDER BY mapping_id, prerequisite_mapping_id`, [id]);
  const [history] = await executor.execute(`SELECT id, version_number, title, status, published_at, archived_at, academic_year_id
    FROM curriculum_versions WHERE course_id=? ORDER BY academic_year_id DESC, version_number DESC`, [version.course_id]);
  const detail = { ...version, subjects, groups, prerequisites, history };
  const snapshot = subjects.map(row => ({ ...row, semester_course_id: version.course_id,
    is_elective: row.classification === 'elective', mapping_status: 'active', subject_status: 'active', semester_status: 'active' }));
  detail.distribution = inspect({ id: version.course_id, total_semesters: version.program_semester_count ?? version.total_semesters },
    toPayload(detail), snapshot).distribution;
  return detail;
}

async function mappings(course, executor = db, lock = false) {
  const [rows] = await executor.execute(catalog + ' WHERE cs.course_id=? ORDER BY sm.semester_number, s.name, cs.id' +
    (lock ? ' FOR UPDATE' : ''), [course]);
  return rows;
}

function inspect(course, payload, catalogRows, grouped = false) {
  const issues = [];
  const byId = new Map(catalogRows.map(row => [Number(row.mapping_id), row]));
  const chosen = new Map();
  const groups = new Map();
  for (const group of payload.groups) {
    if (groups.has(group.code)) issues.push('Elective group codes must be unique.');
    if (group.min_choices > group.max_choices) issues.push('Group ' + group.code + ' has an invalid selection range.');
    groups.set(group.code, { ...group, credits: [] });
  }

  const term = new Map();
  for (const item of payload.subjects) {
    const row = byId.get(item.mapping_id);
    if (chosen.has(item.mapping_id)) issues.push('A mapping may be selected only once.');
    if (!row || String(row.semester_course_id) !== String(course.id) ||
        row.mapping_status !== 'active' || row.subject_status !== 'active' || row.semester_status !== 'active') {
      issues.push('Select active mappings from this program only.');
      continue;
    }
    chosen.set(item.mapping_id, row);
    if (!row.semester_number || Number(row.semester_number) > Number(course.total_semesters)) {
      issues.push(row.semester_name + ' has no valid semester number.');
      continue;
    }
    let bucket = term.get(Number(row.semester_number));
    if (!bucket) {
      bucket = { semester_id: row.semester_id, semester_name: row.semester_name, min: 0, max: 0 };
      term.set(Number(row.semester_number), bucket);
    }
    if (String(bucket.semester_id) !== String(row.semester_id)) issues.push('Only one semester record may represent each semester number.');
    const group = groups.get(item.group_code);
    if (row.is_elective) {
      if (!group || String(group.semester_id) !== String(row.semester_id)) {
        issues.push(row.subject_code + ' requires an elective group in the same semester.');
      } else {
        group.credits.push(Math.round(Number(row.credits) * 10));
      }
    } else if (item.group_code) {
      issues.push(row.subject_code + ' is core and cannot belong to an elective group.');
    } else {
      bucket.min += Math.round(Number(row.credits) * 10);
      bucket.max += Math.round(Number(row.credits) * 10);
    }
  }
  for (const group of groups.values()) {
    const values = group.credits.sort((a, b) => a - b);
    const bucket = [...term.values()].find(value => String(value.semester_id) === String(group.semester_id));
    if (!bucket || group.max_choices > values.length) issues.push('Group ' + group.code + ' needs enough elective subjects for its selection rule.');
    if (bucket) {
      bucket.min += values.slice(0, group.min_choices).reduce((sum, value) => sum + value, 0);
      bucket.max += values.slice(Math.max(0, values.length - group.max_choices)).reduce((sum, value) => sum + value, 0);
    }
  }

  const edges = new Set();
  for (const edge of payload.prerequisites) {
    const target = chosen.get(edge.mapping_id);
    const prior = chosen.get(edge.prerequisite_mapping_id);
    const key = edge.mapping_id + ':' + edge.prerequisite_mapping_id;
    if (edges.has(key)) issues.push('Prerequisites must be unique.');
    edges.add(key);
    if (!target || !prior || Number(prior.semester_number) >= Number(target.semester_number)) {
      issues.push('Prerequisites must be selected from an earlier semester in the same curriculum.');
    }
  }
  const structureIssues = [...new Set(issues)];
  const distribution = [...term.values()].map(bucket => ({ ...bucket, min: bucket.min / 10, max: bucket.max / 10 }));
  if (term.size !== Number(course.total_semesters)) issues.push('Map subjects to every program semester before publishing.');
  const max = [...term.values()].reduce((total, semester) => total + semester.max, 0);
  if (Math.round(Number(payload.required_credits) * 10) > max) issues.push('Program credit requirement exceeds the maximum credits available in this curriculum.');
  if (!grouped) return { issues: [...new Set(issues)], structureIssues, distribution };
  return { issues: [...new Set(issues)], chosen, distribution };
}

function toPayload(version) {
  return {
    required_credits: version.required_credits,
    groups: version.groups,
    prerequisites: version.prerequisites.map(row => ({
      mapping_id: Number(row.mapping_id), prerequisite_mapping_id: Number(row.prerequisite_mapping_id)
    })),
    subjects: version.subjects.map(row => ({ mapping_id: Number(row.mapping_id), group_code: row.group_code, syllabus: row.syllabus })),
  };
}

async function replaceDetails(conn, id, payload, rows) {
  await conn.execute('DELETE FROM curriculum_prerequisites WHERE curriculum_id=?', [id]);
  await conn.execute('DELETE FROM curriculum_version_subjects WHERE curriculum_id=?', [id]);
  await conn.execute('DELETE FROM curriculum_elective_groups WHERE curriculum_id=?', [id]);

  const groupIds = new Map();
  for (const group of payload.groups) {
    const [created] = await conn.execute(`INSERT INTO curriculum_elective_groups
      (curriculum_id, semester_id, code, title, min_choices, max_choices) VALUES (?,?,?,?,?,?)`,
    [id, group.semester_id, group.code, group.title, group.min_choices, group.max_choices]);
    groupIds.set(group.code, created.insertId);
  }

  for (const item of payload.subjects) {
    const row = rows.get(item.mapping_id);
    await conn.execute(`INSERT INTO curriculum_version_subjects
      (curriculum_id, mapping_id, elective_group_id, classification, credits, subject_type,
       subject_code, subject_name, semester_name, semester_number, syllabus) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [id, item.mapping_id, groupIds.get(item.group_code) ?? null, row.is_elective ? 'elective' : 'core',
      row.credits, row.subject_type, row.subject_code, row.subject_name, row.semester_name, row.semester_number, JSON.stringify(item.syllabus)]);
  }

  for (const edge of payload.prerequisites) {
    await conn.execute('INSERT INTO curriculum_prerequisites VALUES (?,?,?)', [id, edge.mapping_id, edge.prerequisite_mapping_id]);
  }
}

async function academicContext(conn, courseId, yearId, active = true) {
  const [[course]] = await conn.execute('SELECT id, status, total_semesters FROM courses WHERE id=? FOR UPDATE', [courseId]);
  const [[year]] = await conn.execute('SELECT status FROM academic_years WHERE id=? FOR UPDATE', [yearId]);
  if (!course || !year || (active && (course.status !== 'active' || year.status !== 'active'))) {
    throw fail(400, 'Select an active program and academic year.');
  }
  return course;
}

async function save(id, input, actor) {
  const saved = await transaction(async conn => {
    const course = await academicContext(conn, input.course_id, input.academic_year_id);
    const rows = await mappings(input.course_id, conn, true);
    const check = inspect(course, input, rows);
    if (check.structureIssues.length) throw fail(422, check.structureIssues.join(' '));
    const catalogRows = new Map(rows.map(row => [Number(row.mapping_id), row]));
    if (id) {
      const [[version]] = await conn.execute('SELECT * FROM curriculum_versions WHERE id=? FOR UPDATE', [id]);
      if (!version) throw fail(404, 'Curriculum version not found.');
      if (version.status !== 'draft' || Number(version.revision) !== input.revision ||
          String(version.course_id) !== String(input.course_id) || String(version.academic_year_id) !== String(input.academic_year_id)) {
        throw fail(409, 'Only the current draft can be edited. Program and year are fixed after creation.');
      }
      await conn.execute('UPDATE curriculum_versions SET title=?, required_credits=?, revision=revision+1 WHERE id=?',
        [input.title, input.required_credits, id]);
    } else {
      const [[latest]] = await conn.execute(`SELECT id, version_number FROM curriculum_versions
        WHERE course_id=? AND academic_year_id=? ORDER BY version_number DESC LIMIT 1 FOR UPDATE`, [input.course_id, input.academic_year_id]);
      if (input.prior_version_id) {
        const [[prior]] = await conn.execute('SELECT id FROM curriculum_versions WHERE id=? AND course_id=?',
          [input.prior_version_id, input.course_id]);
        if (!prior) throw fail(400, 'The source version must belong to the selected program.');
      }
      const [created] = await conn.execute(`INSERT INTO curriculum_versions
        (course_id, academic_year_id, version_number, title, required_credits, prior_version_id, created_by)
        VALUES (?,?,?,?,?,?,?)`, [input.course_id, input.academic_year_id, Number(latest?.version_number ?? 0) + 1,
        input.title, input.required_credits, input.prior_version_id ?? latest?.id ?? null, actor.id]);
      id = created.insertId;
    }
    await replaceDetails(conn, id, input, catalogRows);
    return id;
  });
  return get(saved);
}

async function transition(id, revision, action, actor) {
  return transaction(async conn => {
    const current = await get(id, conn);
    const course = await academicContext(conn, current.course_id, current.academic_year_id,
      action === 'publish' || (action === 'restore' && Boolean(current.published_at)));
    const rows = action === 'publish' || action === 'restore' ? await mappings(current.course_id, conn, true) : [];
    const [[version]] = await conn.execute('SELECT status, revision FROM curriculum_versions WHERE id=? FOR UPDATE', [id]);
    if (Number(version.revision) !== revision) throw fail(409, 'The version changed. Refresh before continuing.');
    if (action === 'archive') {
      if (version.status === 'archived') throw fail(409, 'The version is already archived.');
      await conn.execute(`UPDATE curriculum_versions SET status='archived', archived_at=UTC_TIMESTAMP(),
        revision=revision+1 WHERE id=?`, [id]);
    } else if (action === 'restore') {
      if (version.status !== 'archived') throw fail(409, 'Only archived curricula can be restored.');
      if (current.published_at) {
        const [[conflict]] = await conn.execute(`SELECT id FROM curriculum_versions
          WHERE course_id=? AND academic_year_id=? AND status='published' AND id<>? LIMIT 1 FOR UPDATE`,
        [current.course_id, current.academic_year_id, id]);
        if (conflict) throw fail(409, 'Another curriculum is published for this program and academic year.');
      }
      const payload = toPayload(current);
      const saved = new Map(current.subjects.map(subject => [Number(subject.mapping_id), subject]));
      const snapshot = rows.map(row => {
        const subject = saved.get(Number(row.mapping_id));
        return subject && current.published_at
          ? { ...row, credits: subject.credits, semester_number: subject.semester_number,
            semester_name: subject.semester_name, is_elective: subject.classification === 'elective' }
          : row;
      });
      const validation = inspect(
        { ...course, total_semesters: current.program_semester_count ?? course.total_semesters }, payload, snapshot
      );
      const issues = current.published_at ? validation.issues : validation.structureIssues;
      if (issues.length) throw fail(422, issues.join(' '));
      await conn.execute('UPDATE curriculum_versions SET status=?,revision=revision+1 WHERE id=?',
        [current.published_at ? 'published' : 'draft', id]);
      await Activity.recordInTransaction(conn, { userId: actor.id, performerName: actor.name, role: actor.role,
        module: 'curriculum-management', action: 'restored', entityId: id, entityLabel: current.title,
        description: 'Curriculum restored to ' + (current.published_at ? 'published' : 'draft') + '.' });
    } else {
      if (version.status !== 'draft') throw fail(409, 'Only drafts can be published.');
      const [[conflict]] = await conn.execute(`SELECT id FROM curriculum_versions
        WHERE course_id=? AND academic_year_id=? AND status='published' AND id<>? LIMIT 1 FOR UPDATE`,
      [current.course_id, current.academic_year_id, id]);
      if (conflict) throw fail(409, 'Another curriculum is published for this program and academic year.');
      const payload = toPayload(current);
      const validation = inspect(course, payload, rows, true);
      if (validation.issues.length) throw fail(422, validation.issues.join(' '));
      await replaceDetails(conn, id, payload, validation.chosen);
      await conn.execute(`UPDATE curriculum_versions SET status='published', published_at=UTC_TIMESTAMP(),
        published_by=?, program_semester_count=?, revision=revision+1 WHERE id=?`, [actor.id, course.total_semesters, id]);
    }
    return { id };
  });
}

async function validate(id) {
  const current = await get(id);
  const [[course]] = await db.execute('SELECT id, total_semesters FROM courses WHERE id=?', [current.course_id]);
  return inspect(course, toPayload(current), await mappings(current.course_id));
}

async function assertLegacyMappingChange(conn, id, current, change) {
  const changed = change.status === 'inactive' && current.status === 'active' ||
    change.is_elective !== undefined && Boolean(change.is_elective) !== Boolean(current.is_elective);
  if (!changed || !await ready(conn, 'curriculum_version_subjects')) return;
  const [[used]] = await conn.execute(`SELECT v.id FROM curriculum_version_subjects vs JOIN curriculum_versions v ON v.id=vs.curriculum_id
    WHERE vs.mapping_id=? AND v.published_at IS NOT NULL LIMIT 1`, [id]);
  if (used) throw fail(409, 'A published curriculum uses this mapping. Change membership in a new curriculum version.');
}

module.exports = { list, get, mappings, save, transition, validate, inspect, assertLegacyMappingChange };
