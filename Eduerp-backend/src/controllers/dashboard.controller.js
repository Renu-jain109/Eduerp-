const dashboardModel = require('../models/dashboard.model');

async function getOverview(req, res, next) {
  try {
    const raw=req.query.academic_year_id;
    if(raw!==undefined && (typeof raw!=='string'||!/^\d+$/.test(raw)||Number(raw)<1||!Number.isSafeInteger(Number(raw))))return res.status(400).json({success:false,message:'Invalid academic year.'});
    const data = await dashboardModel.getOverview(raw===undefined?null:Number(raw));
    return res.json({ success: true, data });
  } catch (err) {
    if(err.status)return res.status(err.status).json({success:false,message:err.message});return next(err);
  }
}

module.exports = { getOverview };
