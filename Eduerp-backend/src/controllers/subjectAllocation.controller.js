const model=require('../models/subjectAllocation.model');
const {validationResult}=require('express-validator');
const valid=(req,res)=>{const errors=validationResult(req);if(errors.isEmpty())return true;res.status(400).json({success:false,message:'Validation failed.',errors:errors.array()});return false;};
const error=(res,e)=>res.status(e.status||500).json({success:false,message:e.status?e.message:'Unable to process the allocation request.'});
async function list(req,res){if(!valid(req,res))return;try{res.json({success:true,...await model.list(req.query)});}catch(e){error(res,e);}}
async function get(req,res){if(!valid(req,res))return;try{const data=await model.get(req.params.id);if(!data)return res.status(404).json({success:false,message:'Allocation not found.'});res.json({success:true,data});}catch(e){error(res,e);}}
async function summary(req,res){try{res.json({success:true,data:await model.summary()});}catch(e){error(res,e);}}
async function mappings(req,res){if(!valid(req,res))return;try{res.json({success:true,...await model.eligibleMappings(req.query.course_id,req.query.semester_id,req.query.page||1,req.query.limit||100)});}catch(e){error(res,e);}}
async function faculty(req,res){if(!valid(req,res))return;try{res.json({success:true,...await model.eligibleFaculty(req.query.page||1,req.query.limit||100)});}catch(e){error(res,e);}}
async function save(req,res){if(!valid(req,res))return;try{const id=await model.save(req.params.id,req.body);res.status(req.params.id?200:201).json({success:true,message:'Allocation saved.',data:await model.get(id)});}catch(e){error(res,e);}}
async function status(req,res){if(!valid(req,res))return;try{await model.setStatus(req.params.id,req.path.endsWith('/restore')?'active':'inactive');res.json({success:true,message:'Allocation status updated.',data:await model.get(req.params.id)});}catch(e){error(res,e);}}
module.exports={list,get,summary,mappings,faculty,save,status};
