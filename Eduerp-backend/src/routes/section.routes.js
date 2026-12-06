// Sections routes
const express = require('express');
const { query } = require('express-validator');
const router = express.Router();
const controller = require('../controllers/section.controller');
const { createSectionValidator, updateSectionValidator, listSectionValidator } = require('../validators/section.validator');
const { authenticate, authorize } = require('../middleware/session');

router.get('/', authenticate, authorize('admin'), listSectionValidator, controller.list);
router.get('/summary', authenticate, authorize('admin'), listSectionValidator, controller.summary);
router.get('/coordinators', authenticate, authorize('admin'), query('course_id').isInt({ min: 1 }), controller.coordinators);
router.get('/:id', authenticate, authorize('admin'), controller.getById);
router.post('/', authenticate, authorize('admin'), createSectionValidator, controller.create);
router.patch('/:id', authenticate, authorize('admin'), updateSectionValidator, controller.update);
router.delete('/:id', authenticate, authorize('admin'), controller.archive);
router.post('/:id/restore', authenticate, authorize('admin'), controller.restore);

module.exports = router;
