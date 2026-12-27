'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
process.env.DB_NAME='eduerp_unit_test';
const db=require('../config/db');const model=require('./subject.model');
const input={subject_ids:[2,1],course_id:4,semester_id:7,is_elective:false};
function fixture(t,opts={}){
 const state={committed:[],pending:[],rollbacks:0,commits:0,released:0};
 const c={beginTransaction:async()=>{},commit:async()=>{state.commits++;state.committed.push(...state.pending);state.pending=[]},rollback:async()=>{state.rollbacks++;state.pending=[]},release:()=>{state.released++},execute:async(sql,args)=>{
  if(sql.startsWith('SELECT status FROM subjects'))return [(opts.missingSubject===args[0]?[]:opts.inactiveSubject===args[0]?[{status:'inactive'}]:[{status:'active'}])];
  if(sql.startsWith('SELECT status FROM courses'))return [[{status:opts.courseStatus||'active'}]];
  if(sql.startsWith('SELECT status,course_id FROM semesters'))return [[{status:opts.semesterStatus||'active',course_id:opts.semesterCourse??4}]];
  if(sql.startsWith('SELECT subject_id,is_elective,status'))return [opts.existing||[]];
  if(sql.startsWith('INSERT INTO course_subjects')){if(opts.failOn===args[0])throw Object.assign(new Error('simulated database error'),{code:opts.errorCode||'ER_DUP_ENTRY'});state.pending.push(args[0]);return [{affectedRows:1}];}
  throw Error('Unexpected query: '+sql);
 }};t.mock.method(db,'getConnection',async()=>c);return state;
}
test('creates all missing mappings in a single transaction and preserves identical existing mappings',async t=>{const s=fixture(t,{existing:[{subject_id:1,status:'active',is_elective:0}]});assert.deepEqual(await model.saveBulkMappings(input),{created:[2],already_present:[1],conflicts:[]});assert.deepEqual(s.committed,[2]);assert.equal(s.commits,1);assert.equal(s.rollbacks,0);assert.equal(s.released,1)});
test('rejects invalid program, semester or subject without writes',async t=>{for(const opts of [{missingSubject:1},{inactiveSubject:1},{courseStatus:'inactive'},{semesterStatus:'inactive'},{semesterCourse:99}])await t.test(JSON.stringify(opts),async t=>{const s=fixture(t,opts);await assert.rejects(model.saveBulkMappings(input),{status:400});assert.deepEqual(s.committed,[]);assert.equal(s.rollbacks,1)})});
test('rejects inactive and classification conflicts before insertion',async t=>{for(const row of [{subject_id:1,status:'inactive',is_elective:0},{subject_id:1,status:'active',is_elective:1}])await t.test(row.status,async t=>{const s=fixture(t,{existing:[row]});await assert.rejects(model.saveBulkMappings(input),e=>e.status===409&&e.conflicts.length===1);assert.deepEqual(s.committed,[]);assert.equal(s.rollbacks,1)})});
test('rolls back earlier inserts on database error including concurrent duplicate',async t=>{for(const code of ['ER_DUP_ENTRY','ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT','OTHER'])await t.test(code,async t=>{const s=fixture(t,{failOn:2,errorCode:code});await assert.rejects(model.saveBulkMappings(input),e=>code==='OTHER'?e.code===code:e.status===409);assert.deepEqual(s.committed,[]);assert.equal(s.rollbacks,1);assert.equal(s.released,1)})});
