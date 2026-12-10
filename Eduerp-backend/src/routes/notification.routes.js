const router=require('express').Router();
const {authenticate}=require('../middleware/session');
const service=require('../models/notification.model');
router.use(authenticate);
router.get('/',async(req,res,next)=>{
  const page=Number(req.query.page || 1),limit=Number(req.query.limit || 20);
  const category=req.query.category || '',search=req.query.search || '';
  if (!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(limit)||limit<1||limit>100||
      typeof category!=='string'||category.length>50||typeof search!=='string'||search.length>150||!['','true','false'].includes(String(req.query.unread || '')))
    return res.status(400).json({success:false,message:'Invalid notification filters.'});
  try { res.set('Cache-Control','private, no-store'); res.json({success:true,...await service.list(req.auth,{page,limit,category,search:search.trim(),unread:req.query.unread==='true'})}); }
  catch(error){next(error);}
});
router.get('/preferences', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, data: await service.getPreferences(req.auth) });
  } catch (error) { next(error); }
});
router.put('/preferences', async (req, res, next) => {
  const { email_notifications, in_app_notifications, notice_alerts, academic_alerts } = req.body || {};
  const values = [email_notifications, in_app_notifications, notice_alerts, academic_alerts];
  if (!values.every(v => typeof v === 'boolean')) {
    return res.status(400).json({ success: false, message: 'All preference flags must be booleans.' });
  }
  try {
    res.json({
      success: true,
      data: await service.updatePreferences(req.auth, {
        email_notifications, in_app_notifications, notice_alerts, academic_alerts
      })
    });
  } catch (error) { next(error); }
});
router.post('/read-all',async(req,res,next)=>{try{await service.readAll(req.auth);res.json({success:true});}catch(error){next(error);}});
router.post('/:kind/:id/read',async(req,res,next)=>{
  if (!['event','notice'].includes(req.params.kind)||!/^[1-9]\d*$/.test(req.params.id)) return res.status(400).json({success:false,message:'Invalid notification.'});
  try {await service.read(req.auth,req.params.kind,Number(req.params.id));res.json({success:true});}catch(error){next(error);}
});
router.use((error,req,res,next)=>{if(error.status || error.code==='ER_NO_SUCH_TABLE') return res.status(error.status||503).json({success:false,message:error.status?error.message:'Notifications require approved database migrations.'});next(error);});
module.exports=router;
