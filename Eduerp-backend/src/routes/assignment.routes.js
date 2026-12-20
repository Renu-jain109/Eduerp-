'use strict';
const router = require('express').Router();
const c = require('../controllers/assignment.controller');
const v = require('../validators/assignment.validator');
const { authenticate, authorize } = require('../middleware/session');

router.use(authenticate, authorize('admin'));
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  return res.status(403).json({ success: false, message: 'Assignments are read-only for administrators.' });
});

router.get('/options', c.options);
router.get('/summary', v.summary, c.summary);
router.get('/export', v.list, c.exportRows);
router.get('/reports', c.reports);
router.get('/audit', v.audit, c.audit);
router.get('/students', v.students, c.students);
router.get('/submissions', v.submissions, c.submissions);
router.patch('/submissions/:id/evaluate', v.evaluate, c.evaluate);
router.post('/submissions/:id/reopen', v.id, c.reopenSubmission);
router.delete('/submissions/:id', v.id, c.removeSubmission);

router.get('/', v.list, c.list);
router.post('/', v.create, c.create);
router.get('/:id', v.id, c.get);
router.patch('/:id', v.update, c.update);
router.delete('/:id', v.id, c.remove);
router.post('/:id/submissions', v.addSubmission, c.addSubmission);
router.post('/:id/publish', v.id, c.transition('publish', 'Assignment published.'));
router.post('/:id/unpublish', v.id, c.transition('unpublish', 'Assignment moved back to draft.'));
router.post('/:id/close', v.id, c.transition('close', 'Assignment closed.'));
router.post('/:id/reopen', v.id, c.transition('reopen', 'Assignment reopened.'));

module.exports = router;
