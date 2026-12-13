'use strict';
const db = require('../config/db');
const fail = (status, message) => Object.assign(new Error(message), { status });

function validateScale(input) {
  if (!input || typeof input !== 'object' || typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 100) throw fail(400, 'Enter a scale name of up to 100 characters.');
  if (input.description != null && (typeof input.description !== 'string' || input.description.length > 1000)) throw fail(400, 'Description must be at most 1000 characters.');
  if (!Array.isArray(input.bands) || input.bands.length < 2 || input.bands.length > 50) throw fail(400, 'Provide between 2 and 50 grade bands.');
  const seen = new Set();
  const bands = input.bands.map(b => {
    if (!b || typeof b.grade_letter !== 'string') throw fail(400, 'Each band needs a grade letter.');
    const letter = b.grade_letter.trim().toUpperCase();
    if (!/^[A-Z0-9+\-]{1,5}$/.test(letter) || seen.has(letter)) throw fail(400, 'Grade letters must be unique and use at most 5 letters, digits, + or -.');
    seen.add(letter);
    const num = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(Math.round(v * 100) - v * 100) < 1e-8;
    if (!num(b.min_percentage) || !num(b.max_percentage) || b.min_percentage < 0 || b.max_percentage > 100 || b.min_percentage >= b.max_percentage) throw fail(400, 'Band boundaries must be valid percentages with at most two decimal places.');
    if (!num(b.grade_points) || b.grade_points < 0 || b.grade_points > 99.99 || typeof b.is_pass !== 'boolean') throw fail(400, 'Enter valid grade points and a pass or fail value.');
    return { grade_letter: letter, min_percentage: b.min_percentage, max_percentage: b.max_percentage, grade_points: b.grade_points, is_pass: b.is_pass };
  }).sort((a, b) => a.min_percentage - b.min_percentage);
  if (bands[0].min_percentage !== 0 || bands.at(-1).max_percentage !== 100) throw fail(400, 'Bands must cover the full range from 0 to 100.');
  for (let i = 1; i < bands.length; i++) {
    const prev = bands[i - 1], band = bands[i];
    if (prev.max_percentage !== band.min_percentage) throw fail(400, 'Grade bands must be contiguous and must not overlap.');
    if (prev.grade_points > band.grade_points || (prev.is_pass && !band.is_pass)) throw fail(400, 'Higher bands cannot have lower grade points or change from pass to fail.');
  }
  if (!bands.some(b => b.is_pass) || !bands.some(b => !b.is_pass)) throw fail(400, 'At least one pass and one fail band are required.');
  return { name: input.name.trim(), description: input.description?.trim() || null, bands };
}

async function transaction(fn) {
  const c = await db.getConnection();
  try { await c.beginTransaction(); const result = await fn(c); await c.commit(); return result; }
  catch (error) { await c.rollback(); throw error; } finally { c.release(); }
}
async function insertBands(c, scaleId, bands) {
  for (const b of bands) await c.execute('INSERT INTO grade_bands (scale_id,grade_letter,min_percentage,max_percentage,grade_points,is_pass) VALUES (?,?,?,?,?,?)', [scaleId, b.grade_letter, b.min_percentage, b.max_percentage, b.grade_points, b.is_pass ? 1 : 0]);
}
async function createScale(input) {
  const s = validateScale(input);
  return transaction(async c => { const [r] = await c.execute('INSERT INTO grading_scales (name,description,is_default,is_active) VALUES (?,?,0,0)', [s.name, s.description]); await insertBands(c, r.insertId, s.bands); return { id: r.insertId }; });
}
async function updateScale(id, input) {
  const s = validateScale(input);
  return transaction(async c => {
    const [[scale]] = await c.execute('SELECT id,is_active,is_default FROM grading_scales WHERE id=? FOR UPDATE', [id]);
    if (!scale) throw fail(404, 'Grading scale not found.');
    if (scale.is_active || scale.is_default) throw fail(409, 'Only inactive, non-default scales can be edited.');
    const [[usage]] = await c.execute('SELECT COUNT(*) count FROM semester_results WHERE grading_scale_id=?', [id]);
    if (Number(usage.count)) throw fail(409, 'A scale used by semester results cannot be edited.');
    await c.execute('UPDATE grading_scales SET name=?,description=? WHERE id=?', [s.name, s.description, id]);
    await c.execute('DELETE FROM grade_bands WHERE scale_id=?', [id]);
    await insertBands(c, id, s.bands);
    return { id: Number(id) };
  });
}
async function setDefault(id) {
  return transaction(async c => {
    const [scales] = await c.execute('SELECT id,name,description FROM grading_scales ORDER BY id FOR UPDATE');
    const scale = scales.find(s => Number(s.id) === Number(id));
    if (!scale) throw fail(404, 'Grading scale not found.');
    const [rows] = await c.execute('SELECT grade_letter,min_percentage,max_percentage,grade_points,is_pass FROM grade_bands WHERE scale_id=? ORDER BY min_percentage', [id]);
    validateScale({ ...scale, bands: rows.map(b => ({ ...b, min_percentage: Number(b.min_percentage), max_percentage: Number(b.max_percentage), grade_points: Number(b.grade_points), is_pass: Boolean(b.is_pass) })) });
    await c.execute('UPDATE grading_scales SET is_default=0 WHERE is_default=1');
    await c.execute('UPDATE grading_scales SET is_default=1,is_active=1 WHERE id=?', [id]);
    return { id: Number(id) };
  });
}
module.exports = { validateScale, createScale, updateScale, setDefault };
