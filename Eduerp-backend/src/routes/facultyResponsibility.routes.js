'use strict';
const router = require('express').Router();
const c = require('../controllers/facultyResponsibility.controller');
const v = require('../validators/facultyResponsibility.validator');
const { authenticate, authorize } = require('../middleware/session');

router.use(authenticate, authorize('admin'));

router.get('/options', c.options);
router.get('/summary', v.summary, c.summary);
router.get('/export', v.list, c.exportRows);
router.get('/workload', v.workload, c.workload);
router.get('/history', v.history, c.history);
router.get('/schedules', v.schedules, c.schedules);
router.post('/schedules', v.createSchedule, c.createSchedule);
router.patch('/schedules/:id', v.updateSchedule, c.updateSchedule);
router.post('/bulk', v.bulk, c.bulk);

router.get('/', v.list, c.list);
router.post('/', v.create, c.create);
router.get('/:id', v.id, c.get);
router.patch('/:id', v.update, c.update);
router.post('/:id/complete', v.id, c.transition('complete', 'Responsibility marked as completed.'));
router.post('/:id/reopen', v.id, c.transition('reopen', 'Responsibility reopened.'));
router.post('/:id/cancel', v.id, c.transition('cancel', 'Responsibility cancelled.'));

module.exports = router;
