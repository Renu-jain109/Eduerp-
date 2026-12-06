const test=require('node:test');
const assert=require('node:assert/strict');
const {validationResult}=require('express-validator');
const validator=require('./designation.validator');
const model=require('../models/designation.model');

async function validate(chains,body,params={}) {const req={body,params,query:{}};for(const chain of chains)await chain.run(req);return {req,errors:validationResult(req).array()};}
test('validates supported categories, uppercases codes and checks optional ranks',async()=>{
 const valid=await validate(validator.create,{code:' prof ',name:'Professor',category:'Visiting Faculty',hierarchy_rank:null,status:'active'});
 assert.deepEqual(valid.errors,[]);assert.equal(valid.req.body.code,'PROF');assert.equal(valid.req.body.category,'visiting faculty');
 for(const rank of [0,-1,1.5]){const result=await validate(validator.create,{code:'A',name:'Name',category:'Teaching',hierarchy_rank:rank,status:'active'});assert.ok(result.errors.some(e=>e.path==='hierarchy_rank'));}
 const invalid=await validate(validator.create,{code:'A',name:'Name',category:'Unsupported',status:'active'});assert.ok(invalid.errors.some(e=>e.path==='category'));
});
test('allows an existing record to retain its own legacy category only',async()=>{
 const original=model.get;model.get=async()=>({category:'unclassified'});
 try {assert.deepEqual((await validate(validator.update,{category:'unclassified'},{id:'1'})).errors,[]);assert.ok((await validate(validator.update,{category:'other legacy'},{id:'1'})).errors.some(e=>e.path==='category'));}finally{model.get=original;}
});
