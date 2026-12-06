const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const controller = require('../controllers/auth.controller');
const session = require('../middleware/session');

// Separate stores prevent activation attempts from consuming the login allowance.
function authenticationLimiter() {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { success: false, message: 'Too many attempts. Try again later.' }
  });
}
const loginLimiter = authenticationLimiter();
const activationLimiter = authenticationLimiter();
const issuanceLimiter = authenticationLimiter();
router.post('/login', loginLimiter, controller.login);
router.post('/activate', activationLimiter, controller.activate);
router.get('/me', session.authenticate, (req, res) => res.json({ success: true, user: { id: req.auth.id, name: req.auth.name, role: req.auth.role } }));
router.post('/logout', session.authenticate, session.logout);
router.post('/activation-codes', session.authenticate, session.authorize('admin'), issuanceLimiter, controller.issueCode);
module.exports = router;
