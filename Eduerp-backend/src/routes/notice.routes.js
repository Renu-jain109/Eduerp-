const express = require('express');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/notice.controller');
const { listNoticeValidator, createNoticeValidator, updateNoticeValidator } = require('../validators/notice.validator');

const router = express.Router();
router.get('/', authenticate, authorize('admin'), listNoticeValidator, controller.list);
router.get('/:id', authenticate, authorize('admin'), controller.getById);
router.post('/', authenticate, authorize('admin'), createNoticeValidator, controller.create);
router.patch('/:id', authenticate, authorize('admin'), updateNoticeValidator, controller.update);
module.exports = router;
