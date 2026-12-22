'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const auditPath=require.resolve('../models/activityLog.model');
require.cache[auditPath]={id:auditPath,filename:auditPath,loaded:true,exports:{recordAuthentication:async()=>{}}};
const router=require('./messages.routes');
// The route-level role check. POST / also admits students, whose recipients the model restricts (messages.student.test.js).
const cases=[['get','/recipients',['admin'],['student','faculty','parent']],['post','/',['admin','student'],['faculty','parent']]];
for(const [method,path,allowedRoles,deniedRoles] of cases)test(`${method.toUpperCase()} ${path} allows only ${allowedRoles.join(' and ')}`,async()=>{const route=router.stack.find(x=>x.route?.path===path&&x.route.methods[method]).route;const auth=route.stack[0].handle;for(const role of deniedRoles){let code=200;const res={status(n){code=n;return this},json(){return this}};await auth({auth:{id:1,role}},res,()=>assert.fail(role+' allowed'));assert.equal(code,403);}for(const role of allowedRoles){let allowed=false;await auth({auth:{id:1,role}},{},()=>{allowed=true});assert.equal(allowed,true,role);}});
