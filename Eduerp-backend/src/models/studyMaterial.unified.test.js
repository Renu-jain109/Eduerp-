'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const db = require('../config/db');
const syllabus = require('./syllabus.model');
const materials = require('./studyMaterial.model');

test('draft migration defines shared tables and allocation and unit links', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../../database/migrations/133_unified_study_materials.sql'), 'utf8');
  for (const name of ['course_outcomes', 'syllabus_units', 'study_materials', 'study_material_files', 'study_material_access']) assert.match(sql, new RegExp(`CREATE TABLE ${name}\\s*\\(`));
  assert.match(sql, /FOREIGN KEY \(allocation_id\) REFERENCES subject_allocations\(id\)/);
  assert.match(sql, /FOREIGN KEY \(unit_id\) REFERENCES syllabus_units\(id\)/);
  assert.doesNotMatch(sql, /\b(?:DROP|TRUNCATE)\s+TABLE\b/i);
});

test('faculty attachment validates MIME and rejects empty files without database access', () => {
  assert.throws(() => materials.inspectFile('notes.pdf','application/pdf',Buffer.alloc(0)), error => error.status === 400);
  assert.throws(() => materials.inspectFile('notes.pdf','text/plain',Buffer.from('x')), error => error.status === 415);
});

test('faculty attachment rejects another uploader and rolls back', async () => {
  const original = db.getConnection; let rolledBack = false; let released = false;
  db.getConnection = async () => ({beginTransaction:async()=>{}, rollback:async()=>{rolledBack=true;}, release:()=>{released=true;}, execute:async()=>[[{allocation_id:1,uploaded_by:77,status:'pending'}]]});
  try { await assert.rejects(syllabus.uploadFacultyMaterial(1,42,'notes.pdf','application/pdf',Buffer.from('data')), e => e.status===404); assert.equal(rolledBack,true); assert.equal(released,true); } finally { db.getConnection=original; }
});
test('assigned faculty can upload an attachment for a pending material', async () => {
  const original=db.getConnection;let committed=false,inserted=false;
  db.getConnection=async()=>({beginTransaction:async()=>{},commit:async()=>{committed=true;},rollback:async()=>{},release:()=>{},execute:async(sql,params)=>{if(sql.startsWith('SELECT allocation_id'))return [[{allocation_id:3,uploaded_by:42,status:'pending'}]];if(sql.includes('FROM subject_allocations')){assert.deepEqual(params,[3,42]);return [[{id:3}]];}if(sql.includes('INSERT INTO study_material_files')){inserted=true;return [{}];}throw new Error('Unexpected query');}});
  try{await syllabus.uploadFacultyMaterial(9,42,'notes.pdf','application/pdf',Buffer.from('content'));assert.equal(inserted,true);assert.equal(committed,true);}finally{db.getConnection=original;}
});
test('faculty attachment rejects an unassigned allocation', async () => {
  const original=db.getConnection;let rolledBack=false;
  db.getConnection=async()=>({beginTransaction:async()=>{},rollback:async()=>{rolledBack=true;},release:()=>{},execute:async sql=>sql.startsWith('SELECT allocation_id')?[[{allocation_id:3,uploaded_by:42,status:'pending'}]]:[[]]});
  try{await assert.rejects(syllabus.uploadFacultyMaterial(9,42,'notes.pdf','application/pdf',Buffer.from('content')),e=>e.status===403);assert.equal(rolledBack,true);}finally{db.getConnection=original;}
});
test('faculty cannot replace an already published attachment', async () => {
  const original=db.getConnection;let rolledBack=false;
  db.getConnection=async()=>({beginTransaction:async()=>{},rollback:async()=>{rolledBack=true;},release:()=>{},execute:async sql=>sql.startsWith('SELECT allocation_id')?[[{allocation_id:3,uploaded_by:42,status:'published'}]]:[[{id:3}]]});
  try{await assert.rejects(syllabus.uploadFacultyMaterial(9,42,'notes.pdf','application/pdf',Buffer.from('content')),e=>e.status===409);assert.equal(rolledBack,true);}finally{db.getConnection=original;}
});

test('student listing binds current enrollment and published access', async () => {
  const original=db.execute; db.execute=async (sql,params)=>{assert.deepEqual(params,[42]);assert.match(sql,/m\.status='published'/);assert.match(sql,/ep\.closed_at IS NULL/);assert.match(sql,/student_elective_selections/);assert.match(sql,/sa\.batch_id IS NULL OR sa\.batch_id=ep\.batch_id/);return [[]];};
  try { assert.deepEqual(await materials.studentList(42),[]); } finally { db.execute=original; }
});
test('student download denies a material outside the authorized scope', async () => {
  const original=db.execute;let calls=0;db.execute=async (sql,params)=>{calls++;assert.deepEqual(params,[10,42]);assert.match(sql,/m\.status='published'/);return [[]];};
  try { await assert.rejects(materials.studentFile(10,42),e=>e.status===404);assert.equal(calls,1); } finally { db.execute=original; }
});
test('approval rejects publication without an attachment and rolls back', async () => {
  const original=db.getConnection;let rolledBack=false,writes=0;
  db.getConnection=async()=>({beginTransaction:async()=>{},rollback:async()=>{rolledBack=true;},release:()=>{},execute:async sql=>{if(sql.startsWith('SELECT id,status'))return [[{id:9,status:'pending'}]];if(sql.startsWith('SELECT material_id'))return [[]];writes++;return [[]];}});
  try { await assert.rejects(materials.transition(9,'approve',{id:1}),e=>e.status===409);assert.equal(rolledBack,true);assert.equal(writes,0); } finally {db.getConnection=original;}
});
test('approval publishes a pending material with an attachment', async () => {
  const original=db.getConnection;let committed=false,statement='';
  db.getConnection=async()=>({beginTransaction:async()=>{},commit:async()=>{committed=true;},rollback:async()=>{},release:()=>{},execute:async sql=>{if(sql.startsWith('SELECT id,status'))return [[{id:9,status:'pending'}]];if(sql.startsWith('SELECT material_id'))return [[{material_id:9}]];statement=sql;return [{}];}});
  try { assert.equal(await materials.transition(9,'approve',{id:1}),9);assert.equal(committed,true);assert.match(statement,/UPDATE study_materials SET status/); } finally {db.getConnection=original;}
});
