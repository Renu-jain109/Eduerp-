'use strict';
// plan | apply | verify | counts | cleanup against the isolated QA database only.
const { connectQa, makeContext, lintRows } = require('./lib');
const { build } = require('./dataset');

function summarize(ctx) {
  const rows = Object.entries(ctx.byTable).map(([table, v]) => ({ table, would_insert: v.insert, already_present: v.exists }));
  rows.sort((a, b) => a.table.localeCompare(b.table));
  return rows;
}

/** Dry run: reads the QA database, writes nothing. */
async function plan() {
  const { c, cfg } = await connectQa();
  try {
    await c.query('SET SESSION TRANSACTION READ ONLY');
    const ctx = makeContext(c, { apply: false });
    await build(ctx);
    const problems = await lintRows(c, ctx.rows || []);
    const seen = new Set();
    for (const p of ctx.plan) { if (seen.has(p.seedKey)) problems.push('duplicate natural key in dataset: ' + p.seedKey); seen.add(p.seedKey); }
    return { database: cfg.database, rows: summarize(ctx), insertTotal: ctx.plan.length, existingTotal: ctx.existing, problems };
  } finally { await c.end(); }
}

/** Real insert. Requires --approve <database name>; all-or-nothing in one transaction. */
async function apply({ approve }) {
  const { c, cfg } = await connectQa();
  if (approve !== cfg.database) { await c.end(); throw new Error(`Refusing to write. Re-run with: --approve ${cfg.database}`); }
  try {
    await c.query('START TRANSACTION');
    const ctx = makeContext(c, { apply: true });
    await build(ctx);
    await c.query('COMMIT');
    return { database: cfg.database, rows: summarize(ctx), created: ctx.created, existing: ctx.existing };
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { await c.end(); }
}

async function counts() {
  const { c, cfg } = await connectQa();
  try {
    const [reg] = await c.query('SELECT table_name, COUNT(*) seeded FROM qa_seed_registry GROUP BY table_name ORDER BY table_name');
    const out = [];
    for (const r of reg) { const [[t]] = await c.query('SELECT COUNT(*) n FROM `' + r.table_name + '`'); out.push({ table: r.table_name, seed_owned: Number(r.seeded), total_rows: Number(t.n) }); }
    return { database: cfg.database, rows: out, seedOwnedTotal: out.reduce((s, r) => s + r.seed_owned, 0) };
  } finally { await c.end(); }
}

const QA_STU = "(SELECT st.id FROM students st JOIN institutional_identities ii ON ii.id=st.identity_id WHERE ii.institutional_id LIKE 'QA-STU-%')";
const CHECKS = [
  ['students match their section scope', "SELECT COUNT(*) n FROM students st JOIN sections s ON s.id=st.section_id WHERE s.section_code LIKE 'QA-%' AND (st.course_id<>s.course_id OR st.academic_year_id<>s.academic_year_id OR st.semester_id<>s.semester_id)"],
  ['student batch belongs to student section', "SELECT COUNT(*) n FROM students st JOIN batches b ON b.id=st.batch_id WHERE st.id IN " + QA_STU + " AND b.section_id<>st.section_id"],
  ['QA students without a section', "SELECT COUNT(*) n FROM students WHERE id IN " + QA_STU + " AND section_id IS NULL"],
  ['at most one open enrollment per student', "SELECT COUNT(*) n FROM (SELECT student_id FROM student_enrollment_periods WHERE closed_at IS NULL AND student_id IN " + QA_STU + " GROUP BY student_id HAVING COUNT(*)>1) x"],
  ['active students have exactly one open enrollment', "SELECT COUNT(*) n FROM students st WHERE st.id IN " + QA_STU + " AND st.enrollment_status='enrolled' AND (SELECT COUNT(*) FROM student_enrollment_periods p WHERE p.student_id=st.id AND p.closed_at IS NULL)<>1"],
  ['open enrollment matches student placement', "SELECT COUNT(*) n FROM student_enrollment_periods p JOIN students st ON st.id=p.student_id WHERE p.closed_at IS NULL AND st.id IN " + QA_STU + " AND (p.section_id<=>st.section_id)=0"],
  ['allocations: course/semester/faculty/batch consistent', "SELECT COUNT(*) n FROM subject_allocations a JOIN sections s ON s.id=a.section_id JOIN course_subjects cs ON cs.id=a.course_subject_id JOIN faculty f ON f.id=a.faculty_id LEFT JOIN batches b ON b.id=a.batch_id WHERE s.section_code LIKE 'QA-%' AND (cs.course_id<>s.course_id OR cs.semester_id<>s.semester_id OR f.status<>'active' OR f.employment_status<>'active' OR (a.batch_id IS NOT NULL AND b.section_id<>s.id))"],
  ['attendance records only for rostered students', "SELECT COUNT(*) n FROM attendance_records ar JOIN attendance_sessions s ON s.id=ar.session_id JOIN subject_allocations a ON a.id=s.allocation_id JOIN students st ON st.id=ar.student_id WHERE a.section_id IN (SELECT id FROM sections WHERE section_code LIKE 'QA-%') AND (st.section_id<>a.section_id OR (a.batch_id IS NOT NULL AND st.batch_id<>a.batch_id) OR st.status<>'active' OR st.enrollment_status<>'enrolled')"],
  ['attendance sessions match their timetable slot weekday', "SELECT COUNT(*) n FROM attendance_sessions s JOIN timetable_entries t ON t.id=s.timetable_entry_id JOIN subject_allocations a ON a.id=s.allocation_id WHERE a.section_id IN (SELECT id FROM sections WHERE section_code LIKE 'QA-%') AND (t.allocation_id<>s.allocation_id OR t.weekday<>WEEKDAY(s.session_date)+1)"],
  ['exam schedules: subject in exam scope and date in academic year', "SELECT COUNT(*) n FROM examination_schedules es JOIN examinations e ON e.id=es.examination_id JOIN course_subjects cs ON cs.id=es.course_subject_id JOIN academic_years ay ON ay.id=e.academic_year_id WHERE e.code LIKE 'QA-%' AND (cs.course_id<>e.course_id OR cs.semester_id<>e.semester_id OR es.exam_date<ay.start_date OR es.exam_date>ay.end_date)"],
  ['exam marks belong to the schedule exam', "SELECT COUNT(*) n FROM examination_marks m JOIN examination_results r ON r.id=m.result_id JOIN examination_schedules es ON es.id=m.schedule_id JOIN examinations e ON e.id=es.examination_id WHERE e.code LIKE 'QA-%' AND r.examination_id<>es.examination_id"],
  ['every exam mark has an issued admit card', "SELECT COUNT(*) n FROM examination_marks m JOIN examination_results r ON r.id=m.result_id JOIN examinations e ON e.id=r.examination_id LEFT JOIN examination_admit_cards ac ON ac.examination_id=r.examination_id AND ac.student_id=r.student_id AND ac.status='issued' WHERE e.code LIKE 'QA-%' AND ac.id IS NULL"],
  ['assessment weightage per config <= 100', "SELECT COUNT(*) n FROM (SELECT c.config_id FROM assessment_components c JOIN internal_assessment_configs g ON g.id=c.config_id WHERE g.title LIKE 'QA %' GROUP BY c.config_id HAVING SUM(c.weightage)>100) x"],
  ['assessment marks within component maximum', "SELECT COUNT(*) n FROM assessment_marks m JOIN assessment_components c ON c.id=m.component_id JOIN internal_assessment_configs g ON g.id=c.config_id WHERE g.title LIKE 'QA %' AND m.marks_obtained>c.max_marks"],
  ['assessment marks only for rostered students', "SELECT COUNT(*) n FROM assessment_marks m JOIN assessment_components c ON c.id=m.component_id JOIN internal_assessment_configs g ON g.id=c.config_id JOIN subject_allocations a ON a.id=g.subject_allocation_id JOIN students st ON st.id=m.student_id WHERE g.title LIKE 'QA %' AND (st.section_id<>a.section_id OR (a.batch_id IS NOT NULL AND st.batch_id<>a.batch_id))"],
  ['subject grade letters match grade bands', "SELECT COUNT(*) n FROM subject_grades sg JOIN semester_results sr ON sr.id=sg.semester_result_id WHERE sr.student_id IN " + QA_STU + " AND sg.percentage IS NOT NULL AND NOT EXISTS (SELECT 1 FROM grade_bands b WHERE b.scale_id=sr.grading_scale_id AND b.grade_letter=sg.grade_letter AND ((sg.percentage>=b.min_percentage AND sg.percentage<b.max_percentage) OR (sg.percentage>=100 AND b.max_percentage=100)))"],
  ['SGPA equals credit-weighted grade points of passed subjects', "SELECT COUNT(*) n FROM semester_results sr WHERE sr.student_id IN " + QA_STU + " AND sr.sgpa IS NOT NULL AND ABS(sr.sgpa-(SELECT ROUND(SUM(sg.grade_points*sg.credits)/SUM(sg.credits),2) FROM subject_grades sg WHERE sg.semester_result_id=sr.id AND sg.result_status='pass'))>0.01"],
  ['parent links join a parent to a student identity', "SELECT COUNT(*) n FROM parent_student_relationships r JOIN institutional_identities p ON p.id=r.parent_identity_id JOIN institutional_identities s ON s.id=r.student_identity_id JOIN roles rp ON rp.id=p.role_id JOIN roles rs ON rs.id=s.role_id WHERE p.institutional_id LIKE 'QA-%' AND (rp.name<>'parent' OR rs.name<>'student')"],
  ['QA identities use the .invalid email domain', "SELECT COUNT(*) n FROM institutional_identities WHERE institutional_id LIKE 'QA-%' AND email NOT LIKE '%@qa-seed.invalid'"],
];
// Informational: SQL the app itself runs that does not match the current schema.
const PROBES = [
  ['examination eligibility refresh (uses subject_allocations.academic_year_id)', 'SELECT sa.academic_year_id, sa.semester_id FROM subject_allocations sa LIMIT 1'],
  ['results generation (uses course_subjects.credits / semester_number)', 'SELECT cs.credits, cs.semester_number FROM course_subjects cs LIMIT 1'],
];

async function verify() {
  const { c, cfg } = await connectQa();
  const results = [];
  try {
    for (const [name, sql] of CHECKS) { const [[r]] = await c.query(sql); results.push({ check: name, violations: Number(r.n), ok: Number(r.n) === 0 }); }
    // registry rows must still exist
    const [reg] = await c.query('SELECT table_name, pk_json FROM qa_seed_registry');
    let dangling = 0;
    for (const r of reg) {
      const pk = typeof r.pk_json === 'string' ? JSON.parse(r.pk_json) : r.pk_json;
      const cols = Object.keys(pk);
      const [[x]] = await c.query(`SELECT COUNT(*) n FROM \`${r.table_name}\` WHERE ${cols.map(() => '?? = ?').join(' AND ')}`, cols.flatMap(k => [k, pk[k]]));
      if (!Number(x.n)) dangling++;
    }
    results.push({ check: 'registry rows exist in their tables', violations: dangling, ok: dangling === 0 });
    const probes = [];
    for (const [name, sql] of PROBES) { try { await c.query(sql); probes.push({ probe: name, result: 'compatible' }); } catch (e) { probes.push({ probe: name, result: 'APP/SCHEMA MISMATCH: ' + (e.sqlMessage || e.message) }); } }
    return { database: cfg.database, results, probes, ok: results.every(r => r.ok) };
  } finally { await c.end(); }
}

/** Deletes ONLY registry-listed rows, newest first. Dry unless execute=true. All-or-nothing. */
async function cleanup({ execute, approve }) {
  const { c, cfg } = await connectQa();
  try {
    const [reg] = await c.query('SELECT id, table_name, pk_json FROM qa_seed_registry ORDER BY id DESC');
    const per = {};
    for (const r of reg) per[r.table_name] = (per[r.table_name] || 0) + 1;
    if (!execute) return { database: cfg.database, dryRun: true, wouldDelete: per, total: reg.length };
    if (approve !== cfg.database) throw new Error(`Refusing to delete. Re-run with: --execute --approve ${cfg.database}`);
    await c.query('START TRANSACTION');
    try {
      for (const r of reg) {
        const pk = typeof r.pk_json === 'string' ? JSON.parse(r.pk_json) : r.pk_json;
        const cols = Object.keys(pk);
        await c.query(`DELETE FROM \`${r.table_name}\` WHERE ${cols.map(() => '?? = ?').join(' AND ')}`, cols.flatMap(k => [k, pk[k]]));
        await c.query('DELETE FROM qa_seed_registry WHERE id=?', [r.id]);
      }
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK'); throw new Error('Cleanup rolled back (a non-seed row still references seed data): ' + (e.sqlMessage || e.message)); }
    return { database: cfg.database, deleted: reg.length, perTable: per };
  } finally { await c.end(); }
}

module.exports = { plan, apply, counts, verify, cleanup, CHECKS };
