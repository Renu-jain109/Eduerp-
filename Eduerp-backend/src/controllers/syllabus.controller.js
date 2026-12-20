const model = require('../models/syllabus.model');
const { validationResult } = require('express-validator');

const valid = (req, res) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return true;
  res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  return false;
};

const err = (res, e) =>
  res.status(e.status || 500).json({
    success: false,
    message: e.status ? e.message : 'Internal server error.',
  });

/* ── Course Outcomes ── */
async function getOutcomes(req, res) {
  if (!valid(req, res)) return;
  try {
    const data = await model.listOutcomes(req.params.courseSubjectId, req.auth.id);
    res.json({ success: true, data });
  } catch (e) { err(res, e); }
}

/* ── Syllabus Units ── */
async function getUnits(req, res) {
  if (!valid(req, res)) return;
  try {
    const data = await model.listUnits(req.params.allocationId, req.auth.id);
    res.json({ success: true, data });
  } catch (e) { err(res, e); }
}

async function addUnit(req, res) {
  if (!valid(req, res)) return;
  try {
    const id = await model.createUnit(req.params.allocationId, req.auth.id, req.body);
    const units = await model.listUnits(req.params.allocationId, req.auth.id);
    const unit  = units.find(u => u.id === id);
    res.status(201).json({ success: true, message: 'Unit added.', data: unit });
  } catch (e) { err(res, e); }
}

async function toggleUnit(req, res) {
  if (!valid(req, res)) return;
  try {
    const done = await model.toggleUnit(req.params.unitId, req.auth.id);
    res.json({ success: true, message: done ? 'Unit marked complete.' : 'Unit marked incomplete.' });
  } catch (e) { err(res, e); }
}

async function removeUnit(req, res) {
  if (!valid(req, res)) return;
  try {
    await model.deleteUnit(req.params.unitId, req.auth.id);
    res.json({ success: true, message: 'Unit deleted.' });
  } catch (e) { err(res, e); }
}

/* ── Study Materials ── */
async function getMaterials(req, res) {
  if (!valid(req, res)) return;
  try {
    const data = await model.listMaterials(req.params.allocationId, req.auth.id);
    res.json({ success: true, data });
  } catch (e) { err(res, e); }
}

async function addMaterial(req, res) {
  if (!valid(req, res)) return;
  try {
    const id = await model.addMaterial(req.params.allocationId, req.auth.id, req.body);
    const all = await model.listMaterials(req.params.allocationId, req.auth.id);
    const mat = all.find(m => m.id === id);
    res.status(201).json({ success: true, message: 'Material added.', data: mat });
  } catch (e) { err(res, e); }
}

async function deleteMaterial(req, res) {
  if (!valid(req, res)) return;
  try {
    await model.removeMaterial(req.params.materialId, req.auth.id);
    res.json({ success: true, message: 'Material removed.' });
  } catch (e) { err(res, e); }
}

async function uploadMaterial(req, res) {
  if (!valid(req, res)) return;
  try {
    const mime = (req.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    await model.uploadFacultyMaterial(req.params.materialId, req.auth.id, req.query.filename, mime, req.body);
    res.json({ success: true, message: 'File uploaded for review.' });
  } catch (e) { err(res, e); }
}

/* ── Summary ── */
async function getSummary(req, res) {
  if (!valid(req, res)) return;
  try {
    const data = await model.syllabusSummary(req.params.allocationId, req.auth.id);
    res.json({ success: true, data });
  } catch (e) { err(res, e); }
}

module.exports = {
  getOutcomes, getUnits, addUnit, toggleUnit, removeUnit,
  getMaterials, addMaterial, deleteMaterial, uploadMaterial, getSummary,
};
