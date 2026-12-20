'use strict';
/**
 * /api/faculty-study-materials: faculty-only workspace over the existing study materials store.
 * Identity from the session. Publishing stays with the admin approval workflow in /api/study-materials.
 */
const express = require('express');
const { body, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const m = require('../models/facultyStudyMaterials.model');

const router = express.Router();
const raw = express.raw({ type: m.MIME_LIST, limit: m.MAX_BYTES, inflate: false });

const handle = (fn, status = 200) => async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Invalid request.', errors: errors.array() });
  try {
    res.set('Cache-Control', 'private, no-store');
    const data = await fn(req);
    res.status(status).json(data === undefined ? { success: true } : { success: true, data });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    next(e);
  }
};
const sendFile = (inline) => async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Invalid request.' });
  try {
    const f = await m.file(req.auth, req.params.id, inline ? 'view' : 'download');
    res.attachment(f.original_filename);
    if (inline) {
      res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.original_filename)}`);
      res.set('Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'none'");
    }
    res.type(f.mime_type).set('X-Content-Type-Options', 'nosniff').set('Cache-Control', 'private, no-store').send(f.contents);
  } catch (e) { if (e.status) return res.status(e.status).json({ success: false, message: e.message }); next(e); }
};

const id = param('id').isInt({ min: 1 }).toInt();
const fields = (partial) => {
  const o = (c) => (partial ? c.optional() : c);
  return [
    o(body('title').isString().isLength({ min: 3, max: 200 })),
    o(body('material_type').isIn(m.TYPES)),
    body('description').optional({ nullable: true }).isString().isLength({ max: 2000 }),
    body('visibility').optional().isIn(['class', 'subject']),
    body('unit_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
  ];
};

router.use(authenticate, authorize('faculty'));

router.get('/allocations', handle((req) => m.allocations(req.auth.id)));
router.get('/allocations/:allocationId/units', param('allocationId').isInt({ min: 1 }).toInt(), handle((req) => m.units(req.auth.id, req.params.allocationId)));
router.get('/', [query('allocation_id').isInt({ min: 1 }).toInt(), query('unit_id').optional().isInt({ min: 1 }).toInt(),
  query('status').optional().isIn(['pending', 'published', 'rejected', 'archived']), query('material_type').optional().isIn(m.TYPES),
  query('search').optional().isString().trim().isLength({ max: 100 }), query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt()], handle((req) => m.list(req.auth.id, req.query)));
router.post('/', [body('allocation_id').isInt({ min: 1 }).toInt(), ...fields(false)], handle((req) => m.create(req.auth, req.body), 201));
router.get('/:id', id, handle((req) => m.get(req.auth.id, req.params.id)));
router.patch('/:id', [id, body('allocation_id').optional().isInt({ min: 1 }).toInt(), ...fields(true)], handle((req) => m.update(req.auth, req.params.id, req.body)));
router.put('/:id/file', [id, query('filename').isString().isLength({ min: 1, max: 255 })], raw,
  handle((req) => m.upload(req.auth, req.params.id, req.query.filename, (req.get('Content-Type') || '').split(';')[0].trim().toLowerCase(), req.body)));
router.get('/:id/preview', id, sendFile(true));
router.get('/:id/download', id, sendFile(false));
router.post('/:id/publish', id, handle((req) => m.publish(req.auth, req.params.id)));
router.post('/:id/archive', id, handle((req) => m.archive(req.auth, req.params.id)));
router.delete('/:id', id, handle((req) => m.remove(req.auth, req.params.id)));

module.exports = router;
