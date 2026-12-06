// Parent Routes
const express = require('express');
const router = express.Router();
const parentController = require('../controllers/parent.controller');
const { listParentValidator, createParentValidator, updateParentValidator, linkStudentValidator } = require('../validators/parent.validator');
const { authenticate, authorize } = require('../middleware/session');

router.get('/summary', authenticate, authorize('admin'), parentController.summary);
router.get('/', authenticate, authorize('admin'), listParentValidator, parentController.list);
router.get('/:id', authenticate, authorize('admin'), parentController.getById);
router.post('/', authenticate, authorize('admin'), createParentValidator, parentController.create);
router.patch('/:id', authenticate, authorize('admin'), updateParentValidator, parentController.update);
router.post('/:id/archive', authenticate, authorize('admin'), parentController.archive);
router.post('/:id/restore', authenticate, authorize('admin'), parentController.restore);
router.post('/:id/link-student', authenticate, authorize('admin'), linkStudentValidator, parentController.linkStudent);
router.delete('/:id/unlink-student/:student_identity_id', authenticate, authorize('admin'), parentController.unlinkStudent);

module.exports = router;
