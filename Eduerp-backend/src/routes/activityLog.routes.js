const express = require('express');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/activityLog.controller');
const { listActivityLogValidator } = require('../validators/activityLog.validator');

const router = express.Router();
router.get('/summary', authenticate, authorize('admin'), controller.summary);
router.get('/', authenticate, authorize('admin'), listActivityLogValidator, controller.list);
router.delete('/:id', authenticate, authorize('admin'), controller.remove);
module.exports = router;
