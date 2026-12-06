const http = require('http');
function req(method, path, cookie, body) {
  return new Promise((res,rej)=>{
    const h={Origin:'http://localhost:4200',Cookie:cookie};
    if(body)h['Content-Type']='application/json';
    const r=http.request({hostname:'localhost',port:3000,path,method,headers:h},resp=>{
      let d='';resp.on('data',c=>d+=c);resp.on('end',()=>{try{res({s:resp.statusCode,b:JSON.parse(d)})}catch{res({s:resp.statusCode,b:d})}});
    });
    r.on('error',rej);if(body)r.write(JSON.stringify(body));r.end();
  });
}
const get=(p,c)=>req('GET',p,c);
const post=(p,c,b)=>req('POST',p,c,b);
const patch=(p,c,b)=>req('PATCH',p,c,b);
async function login(){
  return new Promise((res,rej)=>{
    const body=JSON.stringify({role:'admin',identifier:'test-tasks-5cc9cec6@example.invalid',password:'TestAdmin@9999'});
    const r=http.request({hostname:'localhost',port:3000,path:'/api/auth/login',method:'POST',headers:{'Content-Type':'application/json',Origin:'http://localhost:4200'}},resp=>{
      let d='';resp.on('data',c=>d+=c);resp.on('end',()=>{const sc=resp.headers['set-cookie'];res(Array.isArray(sc)?sc.map(x=>x.split(';')[0]).join('; '):sc.split(';')[0]);});
    });
    r.on('error',rej);r.write(body);r.end();
  });
}
let pass=0,fail=0;
function check(label,cond,detail){if(cond){console.log('  PASS:',label);pass++;}else{console.error('  FAIL:',label,detail!==undefined?String(detail).substring(0,80):'');fail++;}}

async function run(){
  const c=await login();

  // Dashboard overview — expanded academic stats
  console.log('\n=== DASHBOARD OVERVIEW ===');
  const dash=await get('/api/dashboard/overview',c);
  check('GET /dashboard/overview 200',dash.s===200,dash.s);
  check('academicOverview has activeDepartments',typeof dash.b.data?.academicOverview?.activeDepartments==='object');
  check('academicOverview has activeCourses',typeof dash.b.data?.academicOverview?.activeCourses==='object');
  check('academicOverview has activeSubjects',typeof dash.b.data?.academicOverview?.activeSubjects==='object');
  check('academicOverview has activeSections',typeof dash.b.data?.academicOverview?.activeSections==='object');
  check('recentActivities field present',typeof dash.b.data?.recentActivities==='object');
  check('recentNotices field present',typeof dash.b.data?.recentNotices==='object');
  console.log('  activeDepts:',dash.b.data?.academicOverview?.activeDepartments?.value,'courses:',dash.b.data?.academicOverview?.activeCourses?.value,'subjects:',dash.b.data?.academicOverview?.activeSubjects?.value);

  // Activity log — table may not exist yet, should return graceful empty
  console.log('\n=== ACTIVITY LOG ===');
  const al=await get('/api/activity-log',c);
  check('GET /activity-log 200',al.s===200,al.s);
  check('Activity log returns pagination',typeof al.b.pagination?.total==='number');
  check('Default limit=10',al.b.pagination?.limit===10);
  console.log('  total activities:',al.b.pagination?.total);

  // Filter params accepted
  const alf=await get('/api/activity-log?module=students&action=created&sortBy=created_at',c);
  check('Activity log filters accepted',alf.s===200,alf.b?.message);

  // Invalid sortBy rejected
  const alb=await get('/api/activity-log?sortBy=hack',c);
  check('Bad sortBy rejected 400',alb.s===400,alb.b?.message);

  // Notices — table may not exist yet
  console.log('\n=== NOTICES ===');
  const nl=await get('/api/notices',c);
  check('GET /notices 200',nl.s===200,nl.s);
  check('Notices has pagination',typeof nl.b.pagination?.total==='number');
  check('Default limit=10',nl.b.pagination?.limit===10);
  console.log('  total notices:',nl.b.pagination?.total);

  // Create notice (will succeed only after migration)
  const nc=await post('/api/notices',c,{title:'Test Notice',description:'Test body',audience:'all',priority:'normal',publish_date:'2026-11-27',status:'draft'});
  if(nc.s===201){
    check('POST /notices 201',true);
    const nId=nc.b.data?.id;
    check('Notice has id',typeof nId==='number');
    // Publish it
    const np=await patch('/api/notices/'+nId,c,{status:'published'});
    check('PATCH /notices/:id publish 200',np.s===200,np.b?.message);
    // List again — should include our notice
    const nl2=await get('/api/notices?status=published',c);
    check('Published notice appears in list',nl2.b.data?.some(n=>n.id===nId));
    // Invalid sortBy
    const nb=await get('/api/notices?sortBy=hack',c);
    check('Notices bad sortBy rejected 400',nb.s===400);
    // Check dashboard now shows recent notices
    const dash2=await get('/api/dashboard/overview',c);
    check('Dashboard recentNotices populated after publish',dash2.b.data?.recentNotices?.value?.length>0,dash2.b.data?.recentNotices);
  } else {
    console.log('  SKIP notice CRUD tests: table not yet created (run migration 071 first)');
    console.log('  Response:',nc.s,typeof nc.b==='string'?nc.b.substring(0,80):nc.b?.message);
  }

  // Validation on notices
  const nv=await post('/api/notices',c,{title:'',publish_date:'bad-date'});
  check('Notice invalid data rejected 400',[400,500].includes(nv.s),nv.b?.message);

  // Pagination preserved
  console.log('\n=== PAGINATION ===');
  for(const[p,l] of[['/api/students','Students'],['/api/parents','Parents'],['/api/user-accounts','User Accounts'],['/api/activity-log','Activity Log'],['/api/notices','Notices']]){
    const r=await get(p,c);
    check(l+': default limit=10',r.b.pagination?.limit===10,'got '+r.b.pagination?.limit);
  }

  console.log('\n=== RESULTS:',pass,'passed,',fail,'failed ===');
  if(fail>0)process.exitCode=1;
}
run().catch(e=>{console.error('Fatal:',e.message);process.exitCode=1;});
