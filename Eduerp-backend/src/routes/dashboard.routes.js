const express = require('express');
const { authenticate, authorize } = require('../middleware/session');
const dashboardController = require('../controllers/dashboard.controller');

const router = express.Router();

router.get('/overview', authenticate, authorize('admin'), dashboardController.getOverview);

module.exports = router;
