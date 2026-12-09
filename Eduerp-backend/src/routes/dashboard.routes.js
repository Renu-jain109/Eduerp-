const express = require('express');
const { authenticate, authorize } = require('../middleware/session');
const dashboardController = require('../controllers/dashboard.controller');
const studentDashboard = require('../models/studentDashboard.model');

const router = express.Router();

router.get('/overview', authenticate, authorize('admin'), dashboardController.getOverview);
for (const [section, load] of Object.entries(studentDashboard)) {
  router.get(`/student/${section}`, authenticate, authorize('student'), async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, data: await load(req.auth) });
  });
}

module.exports = router;
