const router = require('express').Router();
const { body, param } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const c = require('../controllers/syllabus.controller');
const express = require('express');
const studyMaterial = require('../models/studyMaterial.model');

router.use(authenticate, authorize('faculty'));

const allocationId = param('allocationId').isInt({ min: 1 }).toInt();
const unitId       = param('unitId').isInt({ min: 1 }).toInt();
const materialId   = param('materialId').isInt({ min: 1 }).toInt();
const csId         = param('courseSubjectId').isInt({ min: 1 }).toInt();

/* Course Outcomes (read-only for faculty) */
router.get('/course-subjects/:courseSubjectId/outcomes', csId, c.getOutcomes);

/* Syllabus Units */
router.get('/allocations/:allocationId/units',    allocationId, c.getUnits);
router.get('/allocations/:allocationId/summary',  allocationId, c.getSummary);

router.post('/allocations/:allocationId/units',
  allocationId,
  body('title').trim().notEmpty().isLength({ max: 300 }),
  body('lecture_hours').optional().isInt({ min: 0, max: 100 }).toInt(),
  body('course_outcome_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
  c.addUnit
);

router.post('/units/:unitId/toggle', unitId, c.toggleUnit);
router.delete('/units/:unitId',      unitId, c.removeUnit);

/* Study Materials */
router.get('/allocations/:allocationId/materials', allocationId, c.getMaterials);

router.post('/allocations/:allocationId/materials',
  allocationId,
  body('filename').trim().notEmpty().isLength({ max: 200 }),
  body('material_type')
    .optional()
    .isIn(['course_note', 'lecture_note', 'reference', 'assignment']),
  body('unit_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
  c.addMaterial
);

router.delete('/materials/:materialId', materialId, c.deleteMaterial);
router.put('/materials/:materialId/file', materialId, express.raw({ type: studyMaterial.MIME_LIST, limit: studyMaterial.MAX_BYTES, inflate: false }), c.uploadMaterial);

module.exports = router;
