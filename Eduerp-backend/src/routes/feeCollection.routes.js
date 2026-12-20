'use strict';
const router = require('express').Router();
const c = require('../controllers/feeCollection.controller');
const v = require('../validators/feeCollection.validator');
const { authenticate, authorize } = require('../middleware/session');

router.use(authenticate, authorize('admin'));

router.get('/options', c.options);
router.get('/summary', v.summary, c.summary);
router.get('/students', v.students, c.students);
router.get('/students/:studentId/dues', v.studentDues, c.studentDues);
router.get('/export', v.list, c.exportRows);
router.get('/log', v.log, c.log);
router.get('/reconciliation/summary', v.reconciliationSummary, c.reconciliationSummary);
router.post('/reconcile', v.reconcile, c.reconcile);
router.get('/dues', v.dues, c.dues);
router.post('/dues/generate', v.generateDue, c.generateDue);
router.post('/dues', v.createDue, c.createDue);
router.patch('/dues/:id', v.updateDue, c.updateDue);
router.post('/dues/:id/cancel', v.id, c.cancelDue);

router.get('/', v.list, c.list);
router.post('/', v.create, c.create);
router.get('/:id', v.id, c.get);
router.patch('/:id', v.update, c.update);
router.post('/:id/reverse', v.reverse, c.reverse);

module.exports = router;
