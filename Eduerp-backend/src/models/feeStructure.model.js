const db = require('../config/db');
const ActivityLog = require('./activityLog.model');

const fail = (status, message) => Object.assign(new Error(message), { status });

const STRUCTURE_STATUSES = ['draft', 'active', 'archived'];
const REVISION_STATES = ['upcoming', 'applied', 'cancelled'];
const EVENT_ACTIONS = ['created', 'updated', 'activated', 'archived', 'restored', 'revision_scheduled', 'revision_cancelled'];
const ICONS = ['payments', 'school', 'menu_book', 'bed', 'directions_bus', 'receipt_long', 'science', 'local_library', 'sports_soccer', 'category'];

/* ---------- small helpers ---------- */
const like = value => `%${String(value).trim().slice(0, 100).replace(/[\\%_]/g, '\\$&')}%`;
const positive = value => { const n = Number(value); return Number.isInteger(n) && n > 0 ? n : null; };
const paging = q => {
  const limit = Math.min(Math.max(Number.parseInt(q.limit, 10) || 10, 1), 100);
  const page = Math.max(Number.parseInt(q.page, 10) || 1, 1);
  return { page, limit, offset: (page - 1) * limit };
};
const pagination = (page, limit, total) => ({ page, limit, total, totalPages: Math.ceil(total / limit) });
const num = value => (value === null || value === undefined ? null : Number(value));

function text(value, label, { min = 0, max = 255, required = false } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw fail(400, `${label} is invalid.`);
  const trimmed = value.trim();
  if (required && !trimmed) throw fail(400, `${label} is required.`);
  if (trimmed && trimmed.length < min) throw fail(400, `${label} must be at least ${min} characters.`);
  if (trimmed.length > max) throw fail(400, `${label} must be ${max} characters or fewer.`);
  return trimmed || null;
}

/** Amounts stay as text until they reach MySQL, so rupees and paise never pass through floating point. */
function money(value, label = 'Amount') {
  const raw = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : typeof value === 'string' ? value.trim() : '';
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(raw)) throw fail(400, `${label} must be a number with at most 2 decimals, up to 99,999,999.99.`);
  if (Number(raw) <= 0) throw fail(400, `${label} must be greater than zero.`);
  return Number(raw).toFixed(2);
}

function isoDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw fail(400, `${label} must be a valid date.`);
  }
  return value;
}

const bit = (value, label) => {
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value === 0 || value === 1) return value;
  throw fail(400, `${label} must be on or off.`);
};

/* ---------- shared SQL ---------- */
// The amount in force today: the latest revision that has taken effect, else the starting amount.
const CURRENT_AMOUNT = `COALESCE((SELECT r.new_amount FROM fee_structure_revisions r
  WHERE r.structure_id = s.id AND r.status = 'scheduled' AND r.effective_from <= CURDATE()
  ORDER BY r.effective_from DESC, r.id DESC LIMIT 1), s.amount)`;
const NEXT_DATE = `(SELECT DATE_FORMAT(MIN(r.effective_from), '%Y-%m-%d') FROM fee_structure_revisions r
  WHERE r.structure_id = s.id AND r.status = 'scheduled' AND r.effective_from > CURDATE())`;
const NEXT_AMOUNT = `(SELECT r.new_amount FROM fee_structure_revisions r
  WHERE r.structure_id = s.id AND r.status = 'scheduled' AND r.effective_from > CURDATE()
  ORDER BY r.effective_from ASC, r.id ASC LIMIT 1)`;

const STRUCTURE_FROM = `FROM fee_structures s
  JOIN fee_categories c ON c.id = s.category_id
  LEFT JOIN courses co ON co.id = s.course_id
  JOIN academic_years ay ON ay.id = s.academic_year_id`;

const STRUCTURE_FIELDS = `s.id, s.name, s.description, s.status, s.category_id, c.name AS category_name, c.icon AS category_icon,
  c.requires_program, c.allow_multiple_active, s.course_id, co.name AS course_name, s.academic_year_id, ay.name AS academic_year_name,
  s.amount AS base_amount, ${CURRENT_AMOUNT} AS current_amount, DATE_FORMAT(s.effective_from, '%Y-%m-%d') AS effective_from,
  (s.effective_from > CURDATE()) AS not_started, ${NEXT_DATE} AS next_revision_on, ${NEXT_AMOUNT} AS next_revision_amount,
  s.created_at, s.updated_at`;

function shapeStructure(row) {
  const { current_amount: current, base_amount: base, next_revision_amount: nextAmount, not_started: notStarted, requires_program: requires, allow_multiple_active: multiple, ...rest } = row;
  return {
    ...rest, amount: Number(current), base_amount: Number(base), next_revision_amount: num(nextAmount),
    not_started: !!Number(notStarted), requires_program: !!Number(requires), allow_multiple_active: !!Number(multiple)
  };
}

function structureFilters(q) {
  const where = [];
  const params = [];
  if (STRUCTURE_STATUSES.includes(q.status)) { where.push('s.status = ?'); params.push(q.status); }
  const year = positive(q.academic_year_id);
  if (year) { where.push('s.academic_year_id = ?'); params.push(year); }
  const category = positive(q.category_id);
  if (category) { where.push('s.category_id = ?'); params.push(category); }
  if (q.course_id === 'all') where.push('s.course_id IS NULL');
  else if (positive(q.course_id)) { where.push('s.course_id = ?'); params.push(positive(q.course_id)); }
  if (typeof q.search === 'string' && q.search.trim()) {
    const term = like(q.search);
    where.push('(s.name LIKE ? OR c.name LIKE ? OR co.name LIKE ? OR ay.name LIKE ?)');
    params.push(term, term, term, term);
  }
  return { sql: where.length ? where.join(' AND ') : '1 = 1', params };
}

const SORTS = { name: 's.name', amount: 'current_amount', effective_from: 's.effective_from', created_at: 's.created_at' };

async function list(q = {}) {
  const { page, limit, offset } = paging(q);
  const filter = structureFilters(q);
  const sort = SORTS[q.sortBy] || SORTS.created_at;
  const order = q.sortOrder === 'asc' ? 'ASC' : 'DESC';
  const [rows] = await db.execute(`SELECT ${STRUCTURE_FIELDS} ${STRUCTURE_FROM} WHERE ${filter.sql} ORDER BY ${sort} ${order}, s.id DESC LIMIT ${limit} OFFSET ${offset}`, filter.params);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${STRUCTURE_FROM} WHERE ${filter.sql}`, filter.params);
  return { data: rows.map(shapeStructure), pagination: pagination(page, limit, Number(count.total)) };
}

const REVISION_FIELDS = `r.id, r.structure_id, r.previous_amount, r.new_amount, DATE_FORMAT(r.effective_from, '%Y-%m-%d') AS effective_from,
  r.reason, r.status, r.created_at, r.cancelled_at,
  CASE WHEN r.status = 'cancelled' THEN 'cancelled' WHEN r.effective_from > CURDATE() THEN 'upcoming' ELSE 'applied' END AS state,
  (r.status = 'scheduled' AND r.effective_from > CURDATE() AND NOT EXISTS (
     SELECT 1 FROM fee_structure_revisions x WHERE x.structure_id = r.structure_id AND x.status = 'scheduled' AND x.effective_from > r.effective_from)) AS can_cancel`;

function shapeRevision(row) {
  return { ...row, previous_amount: Number(row.previous_amount), new_amount: Number(row.new_amount), can_cancel: !!Number(row.can_cancel) };
}

async function revisions(q = {}) {
  const { page, limit, offset } = paging(q);
  const where = [];
  const params = [];
  if (q.state === 'upcoming') where.push("r.status = 'scheduled' AND r.effective_from > CURDATE()");
  else if (q.state === 'applied') where.push("r.status = 'scheduled' AND r.effective_from <= CURDATE()");
  else if (q.state === 'cancelled') where.push("r.status = 'cancelled'");
  const structureId = positive(q.structure_id);
  if (structureId) { where.push('r.structure_id = ?'); params.push(structureId); }
  if (typeof q.search === 'string' && q.search.trim()) {
    const term = like(q.search);
    where.push('(s.name LIKE ? OR r.reason LIKE ? OR c.name LIKE ?)');
    params.push(term, term, term);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const from = `FROM fee_structure_revisions r JOIN fee_structures s ON s.id = r.structure_id JOIN fee_categories c ON c.id = s.category_id
    LEFT JOIN courses co ON co.id = s.course_id JOIN academic_years ay ON ay.id = s.academic_year_id
    LEFT JOIN users u ON u.id = r.created_by LEFT JOIN institutional_identities ui ON ui.id = u.identity_id`;
  const [rows] = await db.execute(
    `SELECT ${REVISION_FIELDS}, s.name AS structure_name, s.status AS structure_status, c.name AS category_name, co.name AS course_name,
            ay.name AS academic_year_name, ui.full_name AS created_by_name
     ${from} ${whereSql} ORDER BY r.effective_from DESC, r.id DESC LIMIT ${limit} OFFSET ${offset}`, params);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${from} ${whereSql}`, params);
  return { data: rows.map(shapeRevision), pagination: pagination(page, limit, Number(count.total)) };
}

async function get(id) {
  const [[row]] = await db.execute(`SELECT ${STRUCTURE_FIELDS} ${STRUCTURE_FROM} WHERE s.id = ?`, [id]);
  if (!row) throw fail(404, 'Fee structure not found.');
  const [revisionRows] = await db.execute(
    `SELECT ${REVISION_FIELDS}, ui.full_name AS created_by_name
     FROM fee_structure_revisions r LEFT JOIN users u ON u.id = r.created_by LEFT JOIN institutional_identities ui ON ui.id = u.identity_id
     WHERE r.structure_id = ? ORDER BY r.effective_from DESC, r.id DESC`, [id]);
  const [events] = await db.execute(
    'SELECT id, action, note, performer_name, created_at FROM fee_structure_events WHERE structure_id = ? ORDER BY created_at DESC, id DESC', [id]);
  return { ...shapeStructure(row), revisions: revisionRows.map(shapeRevision), events };
}

async function summary() {
  const [[row]] = await db.execute(
    `SELECT COUNT(*) AS total, COALESCE(SUM(status = 'active'), 0) AS active, COALESCE(SUM(status = 'draft'), 0) AS draft,
            COALESCE(SUM(status = 'archived'), 0) AS archived FROM fee_structures`);
  const [[upcoming]] = await db.execute(
    `SELECT COUNT(*) AS total FROM fee_structure_revisions r JOIN fee_structures s ON s.id = r.structure_id
     WHERE r.status = 'scheduled' AND r.effective_from > CURDATE() AND s.status <> 'archived'`);
  return {
    total: Number(row.total), active: Number(row.active), draft: Number(row.draft), archived: Number(row.archived),
    upcoming_revisions: Number(upcoming.total)
  };
}

/* ---------- categories ---------- */
const CATEGORY_FIELDS = `c.id, c.name, c.description, c.icon, c.requires_program, c.allow_multiple_active, c.status,
  (SELECT COUNT(*) FROM fee_structures s WHERE s.category_id = c.id) AS structure_count,
  (SELECT COUNT(*) FROM fee_structures s WHERE s.category_id = c.id AND s.status = 'active') AS active_count`;

function shapeCategory(row) {
  return { ...row, requires_program: !!Number(row.requires_program), allow_multiple_active: !!Number(row.allow_multiple_active),
    structure_count: Number(row.structure_count), active_count: Number(row.active_count) };
}

async function categories() {
  const [rows] = await db.execute(`SELECT ${CATEGORY_FIELDS} FROM fee_categories c ORDER BY (c.status = 'active') DESC, c.name`);
  return rows.map(shapeCategory);
}

async function oneCategory(id) {
  const [[row]] = await db.execute(`SELECT ${CATEGORY_FIELDS} FROM fee_categories c WHERE c.id = ?`, [id]);
  if (!row) throw fail(404, 'Fee category not found.');
  return shapeCategory(row);
}

async function options() {
  const [cats] = await db.execute(`SELECT ${CATEGORY_FIELDS} FROM fee_categories c ORDER BY (c.status = 'active') DESC, c.name`);
  const [courses] = await db.execute("SELECT id, name FROM courses WHERE status = 'active' ORDER BY name");
  const [years] = await db.execute('SELECT id, name, is_current FROM academic_years ORDER BY start_date DESC');
  return {
    categories: cats.map(shapeCategory), courses,
    academic_years: years.map(row => ({ id: row.id, name: row.name, is_current: !!row.is_current })), icons: ICONS
  };
}

function cleanCategory(input, current) {
  const merged = { ...(current || {}), ...input };
  if (!ICONS.includes(merged.icon)) throw fail(400, 'Choose an icon from the list.');
  if (!['active', 'inactive'].includes(merged.status)) throw fail(400, 'Status is invalid.');
  return {
    name: text(merged.name, 'Name', { min: 2, max: 80, required: true }),
    description: text(merged.description, 'Description', { max: 300 }),
    icon: merged.icon, status: merged.status,
    requires_program: bit(merged.requires_program, 'Requires a program'),
    allow_multiple_active: bit(merged.allow_multiple_active, 'Allow several active structures')
  };
}

/* ---------- writes ---------- */
function mapDuplicate(error) {
  if (error.code !== 'ER_DUP_ENTRY') return error;
  const detail = String(error.sqlMessage || error.message || '');
  if (detail.includes('uq_fee_structure_live_name')) return fail(409, 'A fee structure with this name already exists for that academic year.');
  if (detail.includes('uq_fee_revision_live_date')) return fail(409, 'A revision is already scheduled for that date.');
  if (detail.includes('uq_fee_category_name')) return fail(409, 'A fee category with this name already exists.');
  return fail(409, 'This record already exists.');
}

async function inTransaction(work) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw mapDuplicate(error);
  } finally {
    connection.release();
  }
}

const addEvent = (connection, structureId, action, note, auth) => connection.execute(
  'INSERT INTO fee_structure_events (structure_id, action, note, performed_by, performer_name) VALUES (?, ?, ?, ?, ?)',
  [structureId, action, note ?? null, auth.id, auth.name || 'Administrator']);

function audit(auth, req, action, entityId, entityLabel, description) {
  return ActivityLog.record({
    userId: auth.id, performerName: auth.name, role: auth.role, module: 'fee-structure', action,
    entityId: entityId ?? null, entityLabel: entityLabel ?? null, description, ...(req ? ActivityLog.requestContext(req) : {})
  });
}

const todayOf = async connection => {
  const [[row]] = await connection.execute("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today");
  return row.today;
};

async function lockCategory(connection, categoryId) {
  const [[category]] = await connection.execute(
    'SELECT id, name, requires_program, allow_multiple_active, status FROM fee_categories WHERE id = ? FOR UPDATE', [categoryId]);
  if (!category) throw fail(400, 'Choose a fee category.');
  return { ...category, requires_program: !!Number(category.requires_program), allow_multiple_active: !!Number(category.allow_multiple_active) };
}

/** Checks the pieces a structure points at. Everything here must hold before it can be saved. */
async function checkLinks(connection, category, { course_id: courseId, academic_year_id: yearId }) {
  if (category.status !== 'active') throw fail(400, `The ${category.name} category is switched off. Switch it on in Category Rules first.`);
  if (category.requires_program && !courseId) throw fail(400, `${category.name} fees need a specific program.`);
  if (courseId) {
    const [[course]] = await connection.execute("SELECT id FROM courses WHERE id = ? AND status = 'active'", [courseId]);
    if (!course) throw fail(400, 'Choose an active program.');
  }
  const [[year]] = await connection.execute('SELECT id FROM academic_years WHERE id = ?', [yearId]);
  if (!year) throw fail(400, 'Choose an academic year.');
}

/** A category that allows one active structure may have only one per program and year. */
async function checkNoActiveConflict(connection, category, structure, ignoreId) {
  if (category.allow_multiple_active) return;
  const [rows] = await connection.execute(
    `SELECT id, name FROM fee_structures WHERE category_id = ? AND academic_year_id = ? AND course_id <=> ? AND status = 'active' AND id <> ? LIMIT 1`,
    [structure.category_id, structure.academic_year_id, structure.course_id ?? null, ignoreId ?? 0]);
  if (rows.length) {
    throw fail(409, `"${rows[0].name}" is already the active ${category.name} structure for this program and academic year. Archive it first, or schedule a revision instead.`);
  }
}

function cleanStructure(input, current = {}) {
  const merged = { ...current, ...input };
  const courseId = merged.course_id === '' || merged.course_id === undefined || merged.course_id === null ? null : positive(merged.course_id);
  if (merged.course_id !== null && merged.course_id !== undefined && merged.course_id !== '' && !courseId) throw fail(400, 'Choose a valid program.');
  const categoryId = positive(merged.category_id);
  const yearId = positive(merged.academic_year_id);
  if (!categoryId) throw fail(400, 'Choose a fee category.');
  if (!yearId) throw fail(400, 'Choose an academic year.');
  return {
    name: text(merged.name, 'Name', { min: 2, max: 150, required: true }),
    description: text(merged.description, 'Description', { max: 500 }),
    category_id: categoryId, course_id: courseId, academic_year_id: yearId,
    amount: money(merged.amount), effective_from: isoDate(merged.effective_from, 'Start date')
  };
}

async function create(input, auth, req) {
  const data = cleanStructure(input);
  const activate = input.status === 'active';
  if (input.status !== undefined && !['draft', 'active'].includes(input.status)) throw fail(400, 'Status is invalid.');
  const id = await inTransaction(async connection => {
    const category = await lockCategory(connection, data.category_id);
    await checkLinks(connection, category, data);
    if (activate) await checkNoActiveConflict(connection, category, data, null);
    const [inserted] = await connection.execute(
      `INSERT INTO fee_structures (name, category_id, course_id, academic_year_id, amount, description, status, effective_from, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [data.name, data.category_id, data.course_id, data.academic_year_id, data.amount, data.description, activate ? 'active' : 'draft', data.effective_from, auth.id, auth.id]);
    await addEvent(connection, inserted.insertId, 'created', null, auth);
    if (activate) await addEvent(connection, inserted.insertId, 'activated', null, auth);
    return inserted.insertId;
  });
  await audit(auth, req, 'created', id, data.name, `Fee structure "${data.name}" created${activate ? ' and activated' : ''}.`);
  return get(id);
}

const LOCKED_WHEN_ACTIVE = ['category_id', 'course_id', 'academic_year_id', 'amount', 'effective_from'];

async function update(id, input, auth, req) {
  const outcome = await inTransaction(async connection => {
    const [[row]] = await connection.execute(
      `SELECT id, name, description, category_id, course_id, academic_year_id, amount, status, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from
       FROM fee_structures WHERE id = ? FOR UPDATE`, [id]);
    if (!row) throw fail(404, 'Fee structure not found.');
    if (row.status === 'archived') throw fail(409, 'An archived structure cannot be edited. Restore it first.');
    const current = { ...row, amount: String(row.amount) };
    const data = cleanStructure(input, current);

    if (row.status === 'active') {
      const changed = LOCKED_WHEN_ACTIVE.filter(key => String(data[key] ?? '') !== String(key === 'amount' ? Number(current[key]).toFixed(2) : current[key] ?? ''));
      if (changed.length) {
        throw fail(409, 'The category, program, academic year, amount and start date cannot change on an active structure. Schedule a revision for the amount, or archive it and create a new one.');
      }
    } else {
      const category = await lockCategory(connection, data.category_id);
      await checkLinks(connection, category, data);
      // Revisions are measured from the starting amount and date, so those two are frozen once a revision exists.
      const startChanged = data.amount !== Number(current.amount).toFixed(2) || data.effective_from !== current.effective_from;
      if (startChanged) {
        const [existing] = await connection.execute("SELECT id FROM fee_structure_revisions WHERE structure_id = ? AND status = 'scheduled' LIMIT 1", [id]);
        if (existing.length) throw fail(409, 'The starting amount and date cannot change because this structure already has revisions. Cancel them first, or create a new structure.');
      }
    }
    const same = data.name === row.name && (data.description ?? null) === (row.description ?? null)
      && LOCKED_WHEN_ACTIVE.every(key => String(data[key] ?? '') === String(key === 'amount' ? Number(current[key]).toFixed(2) : current[key] ?? ''));
    if (same) return { changed: false, name: row.name };
    await connection.execute(
      `UPDATE fee_structures SET name = ?, description = ?, category_id = ?, course_id = ?, academic_year_id = ?, amount = ?, effective_from = ?, updated_by = ? WHERE id = ?`,
      [data.name, data.description, data.category_id, data.course_id, data.academic_year_id, data.amount, data.effective_from, auth.id, id]);
    await addEvent(connection, id, 'updated', null, auth);
    return { changed: true, name: data.name };
  });
  if (outcome.changed) await audit(auth, req, 'updated', id, outcome.name, `Fee structure "${outcome.name}" updated.`);
  return get(id);
}

async function lockStructure(connection, id) {
  const [[row]] = await connection.execute(
    'SELECT id, name, category_id, course_id, academic_year_id, status FROM fee_structures WHERE id = ? FOR UPDATE', [id]);
  if (!row) throw fail(404, 'Fee structure not found.');
  return row;
}

async function activate(id, auth, req) {
  const name = await inTransaction(async connection => {
    const row = await lockStructure(connection, id);
    if (row.status !== 'draft') throw fail(409, row.status === 'active' ? 'This structure is already active.' : 'Restore this structure before activating it.');
    const category = await lockCategory(connection, row.category_id);
    await checkLinks(connection, category, row);
    await checkNoActiveConflict(connection, category, row, id);
    await connection.execute("UPDATE fee_structures SET status = 'active', updated_by = ? WHERE id = ?", [auth.id, id]);
    await addEvent(connection, id, 'activated', null, auth);
    return row.name;
  });
  await audit(auth, req, 'activated', id, name, `Fee structure "${name}" activated.`);
  return get(id);
}

async function archive(id, note, auth, req) {
  const text_ = text(note, 'Note', { max: 500 });
  const name = await inTransaction(async connection => {
    const row = await lockStructure(connection, id);
    if (row.status === 'archived') throw fail(409, 'This structure is already archived.');
    await connection.execute("UPDATE fee_structures SET status = 'archived', updated_by = ? WHERE id = ?", [auth.id, id]);
    await addEvent(connection, id, 'archived', text_, auth);
    return row.name;
  });
  await audit(auth, req, 'archived', id, name, `Fee structure "${name}" archived.`);
  return get(id);
}

async function restore(id, auth, req) {
  const name = await inTransaction(async connection => {
    const row = await lockStructure(connection, id);
    if (row.status !== 'archived') throw fail(409, 'Only an archived structure can be restored.');
    await connection.execute("UPDATE fee_structures SET status = 'draft', updated_by = ? WHERE id = ?", [auth.id, id]);
    await addEvent(connection, id, 'restored', null, auth);
    return row.name;
  });
  await audit(auth, req, 'restored', id, name, `Fee structure "${name}" restored to draft.`);
  return get(id);
}

async function scheduleRevision(id, input, auth, req) {
  const newAmount = money(input.new_amount, 'New amount');
  const effectiveFrom = isoDate(input.effective_from, 'Revision date');
  const reason = text(input.reason, 'Reason', { min: 3, max: 300, required: true });
  const outcome = await inTransaction(async connection => {
    const [[row]] = await connection.execute(
      "SELECT id, name, status, amount, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from FROM fee_structures WHERE id = ? FOR UPDATE", [id]);
    if (!row) throw fail(404, 'Fee structure not found.');
    if (row.status !== 'active') throw fail(409, 'Only an active structure can be revised. A draft can be edited directly.');
    const today = await todayOf(connection);
    if (effectiveFrom < today) throw fail(400, 'The revision date cannot be in the past.');
    if (effectiveFrom < row.effective_from) throw fail(400, 'The revision date cannot be before the structure starts.');
    const [scheduled] = await connection.execute(
      "SELECT DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from, new_amount FROM fee_structure_revisions WHERE structure_id = ? AND status = 'scheduled' ORDER BY effective_from DESC, id DESC FOR UPDATE", [id]);
    const latest = scheduled[0];
    if (latest && effectiveFrom <= latest.effective_from) {
      throw fail(409, `A revision is already scheduled for ${latest.effective_from}. Choose a later date, or cancel that revision first.`);
    }
    const previous = latest ? Number(latest.new_amount).toFixed(2) : Number(row.amount).toFixed(2);
    if (previous === newAmount) throw fail(400, 'The new amount is the same as the amount in force on that date.');
    const [inserted] = await connection.execute(
      'INSERT INTO fee_structure_revisions (structure_id, previous_amount, new_amount, effective_from, reason, created_by) VALUES (?, ?, ?, ?, ?, ?)',
      [id, previous, newAmount, effectiveFrom, reason, auth.id]);
    await addEvent(connection, id, 'revision_scheduled', `${previous} to ${newAmount} from ${effectiveFrom}. ${reason}`.slice(0, 500), auth);
    return { name: row.name, revisionId: inserted.insertId };
  });
  await audit(auth, req, 'updated', id, outcome.name, `Fee structure "${outcome.name}": revision scheduled for ${effectiveFrom}.`);
  return get(id);
}

async function cancelRevision(revisionId, auth, req) {
  const outcome = await inTransaction(async connection => {
    const [[row]] = await connection.execute(
      `SELECT r.id, r.structure_id, r.status, DATE_FORMAT(r.effective_from, '%Y-%m-%d') AS effective_from, s.name
       FROM fee_structure_revisions r JOIN fee_structures s ON s.id = r.structure_id WHERE r.id = ? FOR UPDATE`, [revisionId]);
    if (!row) throw fail(404, 'Revision not found.');
    if (row.status === 'cancelled') throw fail(409, 'This revision is already cancelled.');
    const today = await todayOf(connection);
    if (row.effective_from <= today) throw fail(409, 'This revision has already taken effect and cannot be cancelled.');
    const [later] = await connection.execute(
      "SELECT id FROM fee_structure_revisions WHERE structure_id = ? AND status = 'scheduled' AND effective_from > ? LIMIT 1", [row.structure_id, row.effective_from]);
    if (later.length) throw fail(409, 'A later revision depends on this one. Cancel the later revision first.');
    await connection.execute("UPDATE fee_structure_revisions SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = ? WHERE id = ?", [auth.id, revisionId]);
    await addEvent(connection, row.structure_id, 'revision_cancelled', `Revision for ${row.effective_from} cancelled.`, auth);
    return row;
  });
  await audit(auth, req, 'updated', outcome.structure_id, outcome.name, `Fee structure "${outcome.name}": revision for ${outcome.effective_from} cancelled.`);
  return get(outcome.structure_id);
}

/* ---------- category writes ---------- */
async function createCategory(input, auth, req) {
  const data = cleanCategory({ icon: 'payments', requires_program: true, allow_multiple_active: false, status: 'active', ...input });
  let inserted;
  try {
    [inserted] = await db.execute(
      `INSERT INTO fee_categories (name, description, icon, requires_program, allow_multiple_active, status, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [data.name, data.description, data.icon, data.requires_program, data.allow_multiple_active, data.status, auth.id, auth.id]);
  } catch (error) { throw mapDuplicate(error); }
  await audit(auth, req, 'created', inserted.insertId, data.name, `Fee category "${data.name}" created.`);
  return oneCategory(inserted.insertId);
}

async function updateCategory(id, input, auth, req) {
  const current = await oneCategory(id);
  const data = cleanCategory(input, current);
  await inTransaction(async connection => {
    await lockCategory(connection, id);
    // A rule may only tighten when the structures that already exist still obey it.
    if (!data.allow_multiple_active && current.allow_multiple_active) {
      const [clash] = await connection.execute(
        `SELECT academic_year_id FROM fee_structures WHERE category_id = ? AND status = 'active' GROUP BY academic_year_id, course_id HAVING COUNT(*) > 1 LIMIT 1`, [id]);
      if (clash.length) throw fail(409, 'Some programs already have several active structures in this category. Archive the extra ones before allowing only one.');
    }
    if (data.requires_program && !current.requires_program) {
      const [open] = await connection.execute("SELECT id FROM fee_structures WHERE category_id = ? AND status <> 'archived' AND course_id IS NULL LIMIT 1", [id]);
      if (open.length) throw fail(409, 'Some structures in this category apply to all programs. Give them a program or archive them first.');
    }
    await connection.execute(
      'UPDATE fee_categories SET name = ?, description = ?, icon = ?, requires_program = ?, allow_multiple_active = ?, status = ?, updated_by = ? WHERE id = ?',
      [data.name, data.description, data.icon, data.requires_program, data.allow_multiple_active, data.status, auth.id, id]);
  });
  await audit(auth, req, 'updated', id, data.name, `Fee category "${data.name}" updated.`);
  return oneCategory(id);
}

/* ---------- reports ---------- */
async function reports(q = {}) {
  const yearId = positive(q.academic_year_id);
  const scope = yearId ? ' AND s.academic_year_id = ?' : '';
  const params = yearId ? [yearId] : [];

  const [byCategory] = await db.execute(
    `SELECT c.id, c.name, c.icon, COUNT(s.id) AS total, COALESCE(SUM(s.status = 'active'), 0) AS active,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN ${CURRENT_AMOUNT} END), 0) AS active_value,
            MIN(CASE WHEN s.status = 'active' THEN ${CURRENT_AMOUNT} END) AS lowest, MAX(CASE WHEN s.status = 'active' THEN ${CURRENT_AMOUNT} END) AS highest
     FROM fee_categories c LEFT JOIN fee_structures s ON s.category_id = c.id${scope}
     GROUP BY c.id, c.name, c.icon ORDER BY c.name`, params);
  const [byProgram] = await db.execute(
    `SELECT s.course_id AS id, COALESCE(co.name, 'All programs') AS name, COUNT(*) AS total, COALESCE(SUM(s.status = 'active'), 0) AS active,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN ${CURRENT_AMOUNT} END), 0) AS active_value
     FROM fee_structures s LEFT JOIN courses co ON co.id = s.course_id
     WHERE s.status <> 'archived'${scope} GROUP BY s.course_id, co.name ORDER BY (s.course_id IS NULL), co.name`, params);
  const [byYear] = await db.execute(
    `SELECT ay.id, ay.name, COUNT(s.id) AS total, COALESCE(SUM(s.status = 'active'), 0) AS active, COALESCE(SUM(s.status = 'draft'), 0) AS draft,
            COALESCE(SUM(s.status = 'archived'), 0) AS archived
     FROM academic_years ay JOIN fee_structures s ON s.academic_year_id = ay.id GROUP BY ay.id, ay.name ORDER BY MAX(ay.start_date) DESC`);
  const [upcoming] = await db.execute(
    `SELECT r.id, r.structure_id, s.name AS structure_name, r.previous_amount, r.new_amount, DATE_FORMAT(r.effective_from, '%Y-%m-%d') AS effective_from, r.reason
     FROM fee_structure_revisions r JOIN fee_structures s ON s.id = r.structure_id
     WHERE r.status = 'scheduled' AND r.effective_from > CURDATE() AND s.status <> 'archived'${scope}
     ORDER BY r.effective_from ASC, r.id ASC LIMIT 5`, params);
  const [[totals]] = await db.execute(
    `SELECT COUNT(*) AS total, COALESCE(SUM(s.status = 'active'), 0) AS active, COALESCE(SUM(s.status = 'draft'), 0) AS draft,
            COALESCE(SUM(s.status = 'archived'), 0) AS archived,
            AVG(CASE WHEN s.status = 'active' THEN ${CURRENT_AMOUNT} END) AS average_active
     FROM fee_structures s WHERE 1 = 1${scope}`, params);

  const numbers = rows => rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key,
    ['name', 'icon', 'structure_name', 'effective_from', 'reason'].includes(key) ? value : num(value)])));
  return {
    academic_year_id: yearId,
    totals: { total: Number(totals.total), active: Number(totals.active), draft: Number(totals.draft), archived: Number(totals.archived),
      average_active: totals.average_active === null ? null : Math.round(Number(totals.average_active) * 100) / 100 },
    by_category: numbers(byCategory), by_program: numbers(byProgram), by_year: numbers(byYear), upcoming: numbers(upcoming)
  };
}

module.exports = {
  fail, list, get, summary, options, revisions, categories, createCategory, updateCategory, reports,
  create, update, activate, archive, restore, scheduleRevision, cancelRevision,
  STRUCTURE_STATUSES, REVISION_STATES, EVENT_ACTIONS, ICONS
};
