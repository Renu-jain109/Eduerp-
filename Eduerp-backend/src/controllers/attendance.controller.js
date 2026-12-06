const model=require('../models/attendance.model'),{validationResult}=require('express-validator');
const activity=require('../models/activityLog.model');
const valid=(req,res)=>{const e=validationResult(req);if(e.isEmpty())return true;res.status(400).json({success:false,message:'Validation failed.',errors:e.array()});return false;};
const error=(res,e)=>res.status(e.status||500).json({success:false,message:e.status?e.message:'Unable to process attendance.'});
async function allocations(req,res){if(!valid(req,res))return;try{res.json({success:true,...await model.allocations(req.auth,req.query)});}catch(e){error(res,e);}}
async function roster(req,res){if(!valid(req,res))return;try{res.json({success:true,data:await model.roster(req.query.allocation_id,req.auth)});}catch(e){error(res,e);}}
async function list(req,res){if(!valid(req,res))return;try{res.json({success:true,...await model.list(req.auth,req.query)});}catch(e){error(res,e);}}
async function summary(req,res){if(!valid(req,res))return;try{res.json({success:true,data:await model.summary(req.auth,req.query)});}catch(e){error(res,e);}}
async function report(req,res){if(!valid(req,res))return;try{res.json({success:true,...await model.report(req.auth,req.query)});}catch(e){error(res,e);}}
async function get(req,res){if(!valid(req,res))return;try{res.json({success:true,data:await model.get(req.params.id,req.auth)});}catch(e){error(res,e);}}
async function save(req,res){if(!valid(req,res))return;try{const id=await model.save(req.params.id,req.auth,req.body);res.status(req.params.id?200:201).json({success:true,message:'Attendance saved.',data:await model.get(id,req.auth)});}catch(e){error(res,e);}}
async function setStatus(req,res){if(!valid(req,res))return;try{const action=req.params.action;await model.setStatus(req.params.id,req.auth,action==='archive'?'archived':'active');await activity.record({userId:req.auth.id,performerName:req.auth.name,module:'attendance',action:action==='archive'?'archived':'restored',entityId:Number(req.params.id),description:`Attendance session ${action==='archive'?'archived':'restored'}.`});res.json({success:true,message:`Attendance session ${action==='archive'?'archived':'restored'}.`});}catch(e){error(res,e);}}
module.exports={allocations,roster,list,summary,get,save,report,setStatus};
