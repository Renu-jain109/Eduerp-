const router = require('express').Router();
const { authenticate, authorize } = require('../middleware/session');
const db = require('../config/db');

// Only return directory labels and identifiers. The detail endpoints enforce
// the same admin permission when a user opens a result.
const directories = [
  ['students', 's.id', 'i.full_name', 's.student_id', 'students s JOIN institutional_identities i ON i.id = s.identity_id'],
  ['faculty', 'f.id', 'i.full_name', 'f.faculty_code', 'faculty f JOIN institutional_identities i ON i.id = f.identity_id'],
  ['departments', 'id', 'name', 'code', 'departments'],
  ['courses', 'id', 'name', 'code', 'courses'],
  ['semesters', 's.id', 's.name', 'c.code', 'semesters s JOIN courses c ON c.id = s.course_id'],
  ['subjects', 'id', 'name', 'code', 'subjects'],
];

router.get('/', authenticate, authorize('admin'), async (req, res) => {
  const term = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  res.set('Cache-Control', 'no-store');
  if (term.length < 2 || term.length > 80) {
    return res.status(400).json({ success: false, message: 'Search must contain 2 to 80 characters.' });
  }

  const groups = await Promise.all(directories.map(async ([module, id, name, code, table]) => {
    const [records] = await db.execute(
      `SELECT ${id} AS id, ${name} AS name, ${code} AS code FROM ${table}
       WHERE LOCATE(LOWER(?), LOWER(${name})) > 0 OR LOCATE(LOWER(?), LOWER(${code})) > 0
       ORDER BY (${code} = ?) DESC, (${name} = ?) DESC, ${name}, ${id} LIMIT 5`,
      [term, term, term, term],
    );
    return { module, records };
  }));
  return res.json({ success: true, data: groups.filter(group => group.records.length) });
});

module.exports = router;
