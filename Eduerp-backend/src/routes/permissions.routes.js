'use strict';
const router = require('express').Router();
const { authenticate } = require('../middleware/session');
const permissions = require('../middleware/permissions');

/** The signed-in user's effective permissions. Any role may read its own; nothing here can be changed. */
router.get('/me', authenticate, async (req, res) => {
  try {
    const data = await permissions.effective(req.auth.role);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { role: req.auth.role, ...data } });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Unable to load permissions.' });
  }
});

module.exports = router;
