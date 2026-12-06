// Course Routes
const express = require('express');
const router = express.Router();
const controller = require('../controllers/course.controller');
const { createCourseValidator, updateCourseValidator, listCourseValidator } = require('../validators/course.validator');
const { authenticate, authorize } = require('../middleware/session');
router.param('id', (req, res, next, id) => /^[1-9]\d*$/.test(id) ? next() : res.status(400).json({ success: false, message: 'Invalid ID.' }));

router.get('/', authenticate, authorize('admin'), listCourseValidator, controller.list);
router.get('/:id', authenticate, authorize('admin'), controller.getById);
router.post('/', authenticate, authorize('admin'), createCourseValidator, controller.create);
router.patch('/:id', authenticate, authorize('admin'), updateCourseValidator, controller.update);
router.delete('/:id', authenticate, authorize('admin'), controller.archive);
router.post('/:id/restore', authenticate, authorize('admin'), controller.restore);

module.exports = router;
