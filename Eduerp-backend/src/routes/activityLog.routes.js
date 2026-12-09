const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/activityLog.controller');
const { listActivityLogValidator } = require('../validators/activityLog.validator');
const { recordAuthentication } = require('../models/activityLog.model');

const router = express.Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(authenticate, authorize('admin'));
router.get('/summary', controller.summary);
router.get('/filters', controller.filters);
router.get('/export', rateLimit({
  windowMs: 60_000, limit: 4, keyGenerator: req => String(req.auth.id), standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many exports. Try again in a minute.' }
}), listActivityLogValidator, controller.csv);
router.get('/', listActivityLogValidator, controller.list);
router.delete('/:id', async (req, res) => {
  await recordAuthentication(req, { category: 'security', action: 'access_denied', outcome: 'failed',
    actor: req.auth, description: 'An attempt to delete an audit record was denied.' });
  return res.status(403).json({ success: false, message: 'Audit records are read-only.' });
});
module.exports = router;
