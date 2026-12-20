const model=require('../models/timetable.model');const {validationResult}=require('express-validator');const log=require('../models/activityLog.model');
function valid(req,res){const e=validationResult(req);if(e.isEmpty())return true;res.status(400).json({success:false,message:'Invalid timetable fields.',errors:e.array()});return false;}
async function list(req,res,next){if(!valid(req,res))return;try{res.json({success:true,data:await model.list(req.auth,req.query)});}catch(e){if(e.status)return res.status(e.status).json({success:false,message:e.message});next(e);}}
async function studentStatus(req,res,next){try{res.set('Cache-Control','private, no-store');res.json({success:true,data:await model.studentStatus(req.auth)});}catch(e){if(e.status)return res.status(e.status).json({success:false,message:e.message});next(e);}}
async function change(req,res,next){if(!valid(req,res))return;try{const action=req.params.action||null;const id=await model.change(req.params.id?Number(req.params.id):null,req.body,action,req.auth);res.status(req.params.id?200:201).json({success:true,data:{id}});}catch(e){if(e.status)return res.status(e.status).json({success:false,message:e.message});next(e);}}
const periods=require('../models/timetablePeriods.model');
async function getPeriods(req,res,next){if(!valid(req,res))return;try{res.json({success:true,data:await periods.list(req.params.year)});}catch(e){next(e);}}
async function setPeriods(req,res,next){if(!valid(req,res))return;try{await periods.replace(req.params.year,req.body.periods,req.auth);res.json({success:true});}catch(e){if(e.status)return res.status(e.status).json({success:false,message:e.message});next(e);}}
module.exports={list,change,studentStatus,getPeriods,setPeriods};
