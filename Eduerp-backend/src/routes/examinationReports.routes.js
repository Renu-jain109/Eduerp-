'use strict';
const router = require('express').Router();
const c = require('../controllers/examinationReports.controller');
const v = require('../validators/examinationReports.validator');
const { authenticate, authorize } = require('../middleware/session');

router.use(authenticate, authorize('admin'));

router.get('/options', c.options);
router.get('/overview', v.filters, c.overview);
router.get('/charts', v.filters, c.charts);
router.get('/subjects', v.subjects, c.subjects);
router.get('/distribution', v.subjects, c.distribution);
router.get('/programs', v.paged, c.programs);
router.get('/performers', v.performers, c.performers);
router.get('/runs', v.runs, c.runs);
router.post('/generate', v.generate, c.generate);

module.exports = router;
