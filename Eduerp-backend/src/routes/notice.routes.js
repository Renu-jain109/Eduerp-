const express = require('express');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/notice.controller');
const { listNoticeValidator, createNoticeValidator, updateNoticeValidator } = require('../validators/notice.validator');

const router = express.Router();
router.get('/feed', authenticate, async (req, res, next) => {
  try {
    const notices = require('../models/notice.model');
    res.set('Cache-Control', 'private, no-store');
    if (req.query.page !== undefined || req.query.limit !== undefined) {
      const page=Number(req.query.page || 1),limit=Number(req.query.limit || 20);
      if (!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(limit)||limit<1||limit>100)
        return res.status(400).json({success:false,message:'Invalid pagination.'});
      return res.json({success:true,...await notices.visiblePage(req.auth,page,limit)});
    }
    res.json({ success: true, data: await notices.visible(req.auth), read_tracking: await notices.targetingAvailable() });
  }
  catch (error) { if (error.status) return res.status(error.status).json({ success:false, message:error.message }); next(error); }
});
router.get('/summary', authenticate, authorize('admin'), async (req,res,next)=>{
  try { res.json({success:true,data:await require('../models/notice.model').summary()}); } catch(error){next(error);}
});
router.post('/:id/read', authenticate, async (req, res, next) => {
  if (!/^[1-9]\d*$/.test(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid notice ID.' });
  try { await require('../models/notice.model').markRead(req.auth, Number(req.params.id)); res.json({ success: true }); }
  catch (error) { if (error.status) return res.status(error.status).json({ success: false, message: error.message }); next(error); }
});
router.get('/:id/targeting', authenticate, authorize('admin'), async (req, res, next) => {
  if (!/^[1-9]\d*$/.test(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid notice ID.' });
  try { res.json({ success: true, data: await require('../models/notice.model').getTargeting(Number(req.params.id)) }); }
  catch (error) { if (error.status) return res.status(error.status).json({ success: false, message: error.message }); next(error); }
});
router.put('/:id/targeting', authenticate, authorize('admin'), async (req, res, next) => {
  const fields = ['department_ids','course_ids','identity_ids'];
  const valid = /^[1-9]\d*$/.test(req.params.id) && fields.every(key => Array.isArray(req.body[key]) &&
    req.body[key].length <= 100 && req.body[key].every(value => Number.isSafeInteger(value) && value > 0) &&
    new Set(req.body[key]).size === req.body[key].length) &&
    (req.body.expires_at == null || req.body.expires_at === '' || (typeof req.body.expires_at === 'string' && !Number.isNaN(Date.parse(req.body.expires_at)))) &&
    (req.body.revise_targeting === undefined || typeof req.body.revise_targeting === 'boolean') &&
    (req.body.revision_note === undefined || typeof req.body.revision_note === 'string');
  if (!valid) return res.status(400).json({ success: false, message: 'Check notice targets and expiry.' });
  try { await require('../models/notice.model').setTargeting(Number(req.params.id), req.body, req.auth); res.json({ success: true }); }
  catch (error) { if (error.status) return res.status(error.status).json({ success: false, message: error.message }); next(error); }
});
router.get('/', authenticate, authorize('admin'), listNoticeValidator, controller.list);
router.get('/:id', authenticate, authorize('admin'), controller.getById);
router.post('/', authenticate, authorize('admin'), createNoticeValidator, controller.create);
router.patch('/:id', authenticate, authorize('admin'), updateNoticeValidator, controller.update);
router.post('/:id/restore', authenticate, authorize('admin'), controller.restore);
router.use((error, _req, res, next) => {
  if (error.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success:false, message:'Notices require the approved database setup.' });
  next(error);
});
module.exports = router;
