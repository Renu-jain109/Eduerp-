'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const auditPath=require.resolve('../models/activityLog.model');
require.cache[auditPath]={id:auditPath,filename:auditPath,loaded:true,exports:{recordAuthentication:async()=>{}}};
const router=require('./studyMaterial.routes');
async function check(handler,allowed){for(const role of ['student','faculty','parent','admin']){let status=200,passed=false;const res={status(value){status=value;return this},json(){return this}};await handler({auth:{id:1,role}},res,()=>{passed=true});assert.equal(passed,allowed.includes(role));if(!passed)assert.equal(status,403);}}
test('student material listing and download require student role',async()=>{for(const path of ['/student','/student/:id/download']){const route=router.stack.find(x=>x.route?.path===path).route;await check(route.stack[1].handle,['student']);}});
test('administrative material operations require admin',async()=>{await check(router.stack[3].handle,['admin']);});
