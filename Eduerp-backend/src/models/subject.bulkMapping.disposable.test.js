'use strict';
// Opt-in disposable MySQL server: never connects to the configured application server.
const {test}=require('node:test'),assert=require('node:assert/strict'),{spawn,spawnSync}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),mysql=require('mysql2/promise');
test('bulk mapping commits atomically and handles concurrent duplicate requests on disposable MySQL',{skip:process.env.RUN_DISPOSABLE_SUBJECT_MYSQL!=='1',timeout:180000},async()=>{
 const base='C:/Program Files/MySQL/MySQL Server 8.0',mysqld=path.join(base,'bin','mysqld.exe'),tmp=path.resolve(os.tmpdir());
 const root=fs.mkdtempSync(path.join(tmp,'eduerp-subject-bulk-'));const realRoot=fs.realpathSync(root);
 if(!realRoot.toLowerCase().startsWith(tmp.toLowerCase()+path.sep)||!path.basename(realRoot).startsWith('eduerp-subject-bulk-'))throw Error('Unsafe disposable directory');
 const data=path.join(realRoot,'data');fs.mkdirSync(data);let server,control,pool;
 try{
  const init=spawnSync(mysqld,['--no-defaults','--initialize-insecure',`--basedir=${base}`,`--datadir=${data}`],{windowsHide:true,encoding:'utf8',timeout:90000});assert.equal(init.status,0,init.stderr);
  const port=await new Promise((resolve,reject)=>{const p=net.createServer();p.once('error',reject);p.listen(0,'127.0.0.1',()=>{const n=p.address().port;p.close(()=>resolve(n))})});assert.notEqual(port,3306);
  server=spawn(mysqld,['--no-defaults',`--basedir=${base}`,`--datadir=${data}`,`--port=${port}`,'--bind-address=127.0.0.1','--console'],{windowsHide:true,stdio:'ignore'});
  for(let n=0;n<60;n++){try{control=await mysql.createConnection({host:'127.0.0.1',port,user:'root',multipleStatements:true});break}catch{await new Promise(r=>setTimeout(r,1000))}}
  assert.ok(control,'Disposable server did not start');const [[identity]]=await control.query('SELECT @@datadir folder,@@port port');assert.equal(path.resolve(identity.folder).toLowerCase(),data.toLowerCase());assert.equal(Number(identity.port),port);
  await control.query("CREATE DATABASE eduerp_iso_subject_bulk; USE eduerp_iso_subject_bulk; CREATE TABLE subjects(id BIGINT UNSIGNED PRIMARY KEY,status VARCHAR(20) NOT NULL) ENGINE=InnoDB; CREATE TABLE courses(id BIGINT UNSIGNED PRIMARY KEY,status VARCHAR(20) NOT NULL) ENGINE=InnoDB; CREATE TABLE semesters(id BIGINT UNSIGNED PRIMARY KEY,status VARCHAR(20) NOT NULL,course_id BIGINT UNSIGNED NOT NULL) ENGINE=InnoDB; CREATE TABLE course_subjects(id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,subject_id BIGINT UNSIGNED NOT NULL,course_id BIGINT UNSIGNED NOT NULL,semester_id BIGINT UNSIGNED NOT NULL,is_elective TINYINT NOT NULL,status VARCHAR(20) NOT NULL,UNIQUE KEY uq_mapping(course_id,semester_id,subject_id)) ENGINE=InnoDB; INSERT INTO subjects VALUES(1,'active'),(2,'active'),(3,'active'); INSERT INTO courses VALUES(4,'active'); INSERT INTO semesters VALUES(7,'active',4);");
  Object.assign(process.env,{DB_HOST:'127.0.0.1',DB_PORT:String(port),DB_USER:'root',DB_PASSWORD:'',DB_NAME:'eduerp_iso_subject_bulk',DB_TLS_ENABLED:'',DB_TLS_CA:'',DB_TLS_SERVER_NAME:''});
  pool=require('../config/db');const model=require('./subject.model');const group={subject_ids:[1,2],course_id:4,semester_id:7,is_elective:false};
  const outcomes=await Promise.allSettled([model.saveBulkMappings(group),model.saveBulkMappings(group)]);assert.ok(outcomes.some(x=>x.status==='fulfilled'&&x.value.created.length===2));
  for(const out of outcomes)if(out.status==='rejected')assert.equal(out.reason.status,409);
  const again=await model.saveBulkMappings(group);assert.deepEqual(again.created,[]);assert.deepEqual(again.already_present,[1,2]);
  const [[count]]=await control.query('SELECT COUNT(*) n FROM course_subjects');assert.equal(count.n,2);
  await assert.rejects(model.saveBulkMappings({...group,subject_ids:[1,3],is_elective:true}),e=>e.status===409&&e.conflicts[0].subject_id===1);
  const [[after]]=await control.query('SELECT COUNT(*) n FROM course_subjects');assert.equal(after.n,2);
 }finally{
  if(pool)await pool.end().catch(()=>{});if(control){await control.query('SHUTDOWN').catch(()=>{});await control.end().catch(()=>{})}if(server){server.kill();await new Promise(resolve=>{if(server.exitCode!==null)return resolve();const timer=setTimeout(resolve,15000);server.once('close',()=>{clearTimeout(timer);resolve()})})}
  let removed=false;for(let n=0;n<10&&!removed;n++){try{fs.rmSync(realRoot,{recursive:true,force:true});removed=true}catch{await new Promise(r=>setTimeout(r,1000))}}
  if(!removed)console.warn('Disposable test directory could not be removed: '+realRoot);
 }
});
