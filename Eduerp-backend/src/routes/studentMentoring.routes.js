'use strict';
const router = require('express').Router();
const c = require('../controllers/studentMentoring.controller');
const v = require('../validators/studentMentoring.validator');
const { authenticate, authorize } = require('../middleware/session');

router.use(authenticate, authorize('admin'));

router.get('/options', c.options);
router.get('/students', v.students, c.students);
router.get('/summary', v.summary, c.summary);
router.get('/reports', v.reports, c.reports);
router.get('/export', v.list, c.exportRows);
router.get('/activity', v.activity, c.activity);
router.get('/sessions', v.sessions, c.sessions);
router.post('/sessions', v.createSession, c.createSession);
router.patch('/sessions/:id', v.updateSession, c.updateSession);
router.get('/plans', v.plans, c.plans);
router.post('/plans', v.createPlan, c.createPlan);
router.patch('/plans/:id', v.updatePlan, c.updatePlan);

router.get('/', v.list, c.list);
router.post('/', v.create, c.create);
router.get('/:id', v.id, c.get);
router.patch('/:id', v.update, c.update);
router.post('/:id/resolve', v.transition, c.transition('resolve', 'Case marked as resolved.'));
router.post('/:id/reopen', v.transition, c.transition('reopen', 'Case reopened.'));
router.post('/:id/close', v.transition, c.transition('close', 'Case closed.'));

module.exports = router;
