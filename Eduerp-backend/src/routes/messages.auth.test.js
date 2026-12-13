'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const auditPath=require.resolve('../models/activityLog.model');
require.cache[auditPath]={id:auditPath,filename:auditPath,loaded:true,exports:{recordAuthentication:async()=>{}}};
const router=require('./messages.routes');
for(const [method,path] of [['post','/'],['get','/recipients']])test(`${method.toUpperCase()} ${path} requires admin`,async()=>{const route=router.stack.find(x=>x.route?.path===path&&x.route.methods[method]).route;const auth=route.stack[0].handle;for(const role of ['student','faculty','parent']){let code=200;const res={status(n){code=n;return this},json(){return this}};await auth({auth:{id:1,role}},res,()=>assert.fail('non-admin allowed'));assert.equal(code,403);}let allowed=false;await auth({auth:{id:1,role:'admin'}},{},()=>{allowed=true});assert.equal(allowed,true);});
