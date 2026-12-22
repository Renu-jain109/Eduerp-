'use strict';
const express = require('express');
const router = express.Router();
const c = require('../controllers/studyMaterial.controller');
const v = require('../validators/studyMaterial.validator');
const { MIME_LIST, MAX_BYTES } = require('../models/studyMaterial.model');
const { authenticate, authorize } = require('../middleware/session');

const raw = express.raw({ type: MIME_LIST, limit: MAX_BYTES, inflate: false });

router.get('/student', authenticate, authorize('student'), c.studentList);
router.get('/student/:id/download', authenticate, authorize('student'), v.id, c.studentDownload);
router.get('/student/:id/preview', authenticate, authorize('student'), v.id, c.studentPreview);
router.use(authenticate, authorize('admin'));
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  return res.status(403).json({ success: false, message: 'Study materials are read-only for administrators.' });
});

router.get('/options', c.options);
router.get('/summary', v.summary, c.summary);
router.get('/export', v.list, c.exportRows);
router.get('/faculty-uploads', v.facultyUploads, c.facultyUploads);
router.get('/analytics', c.analytics);
router.post('/bulk', v.bulk, c.bulk);

router.get('/', v.list, c.list);
router.post('/', v.create, c.create);
router.get('/:id', v.id, c.get);
router.patch('/:id', v.update, c.update);
router.delete('/:id', v.id, c.remove);
router.put('/:id/file', v.id, raw, c.upload);
router.get('/:id/preview', v.id, c.file(true));
router.get('/:id/download', v.id, c.file(false));
router.post('/:id/approve', v.id, c.transition('approve', 'Study material published.'));
router.post('/:id/reject', v.reject, c.transition('reject', 'Study material rejected.'));
router.post('/:id/archive', v.id, c.transition('archive', 'Study material archived.'));
router.post('/:id/restore', v.id, c.transition('restore', 'Study material restored.'));

module.exports = router;
