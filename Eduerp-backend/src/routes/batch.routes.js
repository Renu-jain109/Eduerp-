// Batches routes
const express = require('express');
const router = express.Router();
const controller = require('../controllers/batch.controller');
const { createBatchValidator, updateBatchValidator, listBatchValidator } = require('../validators/batch.validator');
const { authenticate, authorize } = require('../middleware/session');

router.get('/', authenticate, authorize('admin'), listBatchValidator, controller.list);
router.get('/summary', authenticate, authorize('admin'), listBatchValidator, controller.summary);
router.get('/:id', authenticate, authorize('admin'), controller.getById);
router.post('/', authenticate, authorize('admin'), createBatchValidator, controller.create);
router.patch('/:id', authenticate, authorize('admin'), updateBatchValidator, controller.update);
router.delete('/:id', authenticate, authorize('admin'), controller.archive);
router.post('/:id/restore', authenticate, authorize('admin'), controller.restore);

module.exports = router;
