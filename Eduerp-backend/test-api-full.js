// Live API test for Students, Parents, User Accounts modules
const http = require('http');

function request(options, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(data) }); }
        catch { resolve({ status: res.statusCode, headers: res.headers, body: data }); }
      });
    });
    req.on('error', reject);
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

let sessionCookie = '';

async function api(method, path, body) {
  const opts = {
    hostname: 'localhost', port: 3000, path: '/api' + path, method,
    headers: {
      'Content-Type': 'application/json',
      'Origin': 'http://localhost:4200',
      ...(sessionCookie ? { Cookie: sessionCookie } : {})
    }
  };
  return request(opts, body ? JSON.stringify(body) : undefined);
}

function pass(label, cond, detail) {
  if (cond) console.log('  PASS:', label);
  else console.error('  FAIL:', label, detail || '');
}

async function run() {
  console.log('\n=== AUTHENTICATION ===');
  const login = await api('POST', '/auth/login', { role: 'admin', identifier: 'test-api-a6de1d33@example.invalid', password: 'TestAdmin@9999' });
  pass('Admin login 200', login.status === 200, login.body);
  pass('Login returns user', login.body?.success === true, login.body);
  const setCookie = login.headers['set-cookie'];
  if (setCookie) {
    sessionCookie = Array.isArray(setCookie) ? setCookie.map(c => c.split(';')[0]).join('; ') : setCookie.split(';')[0];
    console.log('  Session cookie obtained');
  } else {
    console.error('  FAIL: No session cookie - all authenticated tests will fail');
  }

  // ==================== USER ACCOUNTS ====================
  console.log('\n=== USER ACCOUNTS ===');

  const ua1 = await api('GET', '/user-accounts');
  pass('GET /user-accounts 200', ua1.status === 200, ua1.body?.message);
  pass('List has success:true', ua1.body?.success === true);
  pass('List has pagination', typeof ua1.body?.pagination?.total === 'number');
  pass('List limit=10 default', ua1.body?.pagination?.limit === 10, `got ${ua1.body?.pagination?.limit}`);
  pass('No password_hash in response', !JSON.stringify(ua1.body).includes('password_hash'));
  pass('No code_hash in response', !JSON.stringify(ua1.body).includes('code_hash'));

  const me = await api('GET', '/user-accounts/me/identity');
  pass('GET /user-accounts/me/identity 200', me.status === 200, me.body);
  const myIdentityId = me.body?.identity_id;
  pass('me/identity returns identity_id', typeof myIdentityId === 'number');

  // Find a non-admin identity to generate activation code for
  const uaList = ua1.body?.data || [];
  const noAccount = uaList.find(a => a.account_status === 'no_account');
  if (noAccount) {
    const genCode = await api('POST', `/user-accounts/${noAccount.identity_id}/generate-activation-code`);
    pass('Generate activation code 200/201', [200, 201].includes(genCode.status), genCode.body);
    pass('Code returned (plain, one-time)', typeof genCode.body?.data?.activationCode === 'string' || typeof genCode.body?.activationCode === 'string', genCode.body);
    pass('No hash in code response', !JSON.stringify(genCode.body).includes('hash'), genCode.body);
  } else {
    console.log('  SKIP: generate-activation-code (no no_account identity in page)');
  }

  // Self-suspend guard
  if (myIdentityId) {
    const selfSuspend = await api('POST', `/user-accounts/${myIdentityId}/suspend`);
    pass('Self-suspend rejected (400/403)', [400, 403].includes(selfSuspend.status), selfSuspend.body);
  }

  // Reactivate guard: try reactivating an active account
  const activeAcc = uaList.find(a => a.account_status === 'active' && a.identity_id !== myIdentityId);
  if (activeAcc) {
    const reactivateActive = await api('POST', `/user-accounts/${activeAcc.identity_id}/reactivate`);
    pass('Reactivate non-suspended rejected (400)', reactivateActive.status === 400, reactivateActive.body);
  }

  // Filter by role
  const uaAdmin = await api('GET', '/user-accounts?role=admin');
  pass('Filter by role=admin', uaAdmin.status === 200 && (uaAdmin.body?.data || []).every(a => a.role === 'admin'));

  // Filter by account_status
  const uaPending = await api('GET', '/user-accounts?account_status=active');
  pass('Filter by account_status=active', uaPending.status === 200);

  // ==================== STUDENTS ====================
  console.log('\n=== STUDENTS ===');

  const st1 = await api('GET', '/students');
  pass('GET /students 200', st1.status === 200, st1.body?.message);
  pass('Students success:true', st1.body?.success === true);
  pass('Students has pagination', typeof st1.body?.pagination?.total === 'number');
  pass('Students limit=10 default', st1.body?.pagination?.limit === 10, `got ${st1.body?.pagination?.limit}`);

  // Need a valid department + course + academic_year + semester for create test
  const depts = await api('GET', '/departments?limit=5&status=active');
  const courses = await api('GET', '/courses?limit=5&status=active');
  const ays = await api('GET', '/academic-years?limit=5&status=active');
  const sems = await api('GET', '/semesters?limit=5');

  const dept = depts.body?.data?.[0];
  const course = courses.body?.data?.[0];
  const ay = ays.body?.data?.[0];
  const sem = sems.body?.data?.[0];

  if (dept && course && ay && sem) {
    console.log(`  Using: dept=${dept.id}, course=${course.id}, ay=${ay.id}, sem=${sem.id}`);

    // Create student
    const createPayload = {
      full_name: 'Test Student API',
      email: 'teststudent-api-' + Date.now() + '@example.invalid',
      mobile: '9000000001',
      department_id: dept.id,
      course_id: course.id,
      academic_year_id: ay.id,
      semester_id: sem.id,
      admission_date: '2024-06-01',
      enrollment_status: 'enrolled'
    };
    const createSt = await api('POST', '/students', createPayload);
    pass('POST /students 201', createSt.status === 201, createSt.body?.message);
    pass('Student has student_id', typeof createSt.body?.data?.student_id === 'string', createSt.body);
    pass('Student ID format STU+year', /^STU\d{7}$/.test(createSt.body?.data?.student_id || ''), createSt.body?.data?.student_id);

    const newStudentId = createSt.body?.data?.id;
    if (newStudentId) {
      // Get by ID
      const getSt = await api('GET', `/students/${newStudentId}`);
      pass('GET /students/:id 200', getSt.status === 200);
      pass('Student detail has full_name', getSt.body?.data?.full_name === 'Test Student API');

      // Update
      const updateSt = await api('PATCH', `/students/${newStudentId}`, { enrollment_status: 'enrolled', full_name: 'Test Student API Updated' });
      pass('PATCH /students/:id 200', updateSt.status === 200, updateSt.body);

      // Archive
      const archiveSt = await api('POST', `/students/${newStudentId}/archive`);
      pass('POST /students/:id/archive 200', archiveSt.status === 200, archiveSt.body);

      // Restore
      const restoreSt = await api('POST', `/students/${newStudentId}/restore`);
      pass('POST /students/:id/restore 200', restoreSt.status === 200, restoreSt.body);

      // Double-restore should fail (already active)
      const restoreSt2 = await api('POST', `/students/${newStudentId}/restore`);
      pass('Restore already-active returns 400', restoreSt2.status === 400, restoreSt2.body);
    }

    // Validation: bad email
    const badCreate = await api('POST', '/students', { ...createPayload, email: 'not-an-email' });
    pass('Invalid email rejected 400', badCreate.status === 400);

    // Compatibility check: mismatched course/department — only if we have a second dept
    const dept2 = depts.body?.data?.[1];
    if (dept2 && dept2.id !== dept.id) {
      const incompatible = await api('POST', '/students', { ...createPayload, department_id: dept2.id });
      pass('Incompatible dept/course rejected 400', incompatible.status === 400, incompatible.body?.message);
    }
  } else {
    console.log('  SKIP: Student CRUD tests - master data not available (departments/courses/academic-years/semesters)');
    console.log(`  depts:${depts.status} courses:${courses.status} ays:${ays.status} sems:${sems.status}`);
  }

  // Search and filter
  const stSearch = await api('GET', '/students?search=test&page=1&limit=10');
  pass('Students search param accepted', stSearch.status === 200);
  const stBadSort = await api('GET', '/students?sortBy=invalid_field');
  pass('Invalid sortBy rejected 400', stBadSort.status === 400);

  // ==================== PARENTS ====================
  console.log('\n=== PARENTS ===');

  const pa1 = await api('GET', '/parents');
  pass('GET /parents 200', pa1.status === 200, pa1.body?.message);
  pass('Parents success:true', pa1.body?.success === true);
  pass('Parents has pagination', typeof pa1.body?.pagination?.total === 'number');
  pass('Parents limit=10 default', pa1.body?.pagination?.limit === 10, `got ${pa1.body?.pagination?.limit}`);

  // Create parent
  const createParent = await api('POST', '/parents', {
    full_name: 'Test Parent API',
    email: 'testparent-api-' + Date.now() + '@example.invalid',
    mobile: '9000000002'
  });
  pass('POST /parents 201', createParent.status === 201, createParent.body?.message);
  pass('Parent has parent_id', typeof createParent.body?.data?.parent_id === 'string', createParent.body);
  pass('Parent ID format PAR+year', /^PAR\d{7}$/.test(createParent.body?.data?.parent_id || ''), createParent.body?.data?.parent_id);

  const newParentId = createParent.body?.data?.id;
  if (newParentId) {
    // Get by ID
    const getPa = await api('GET', `/parents/${newParentId}`);
    pass('GET /parents/:id 200', getPa.status === 200);
    pass('Parent detail has linked_student_list', Array.isArray(getPa.body?.data?.linked_student_list));

    // Update
    const updatePa = await api('PATCH', `/parents/${newParentId}`, { full_name: 'Test Parent API Updated' });
    pass('PATCH /parents/:id 200', updatePa.status === 200, updatePa.body);

    // Link to non-student identity (should reject)
    if (myIdentityId) {
      const badLink = await api('POST', `/parents/${newParentId}/link-student`, { student_identity_id: myIdentityId });
      pass('Link non-student identity rejected', [400, 404, 422].includes(badLink.status), badLink.body);
    }

    // Archive
    const archivePa = await api('POST', `/parents/${newParentId}/archive`);
    pass('POST /parents/:id/archive 200', archivePa.status === 200, archivePa.body);

    // Restore
    const restorePa = await api('POST', `/parents/${newParentId}/restore`);
    pass('POST /parents/:id/restore 200', restorePa.status === 200, restorePa.body);
  }

  // Invalid sortBy
  const paBadSort = await api('GET', '/parents?sortBy=hacked');
  pass('Parents invalid sortBy rejected 400', paBadSort.status === 400);

  // ==================== PAGINATION VERIFICATION ====================
  console.log('\n=== PAGINATION VERIFICATION ===');
  const p1 = await api('GET', '/students?limit=10');
  pass('Students: limit=10 honored', p1.body?.pagination?.limit === 10);
  const p2 = await api('GET', '/parents?limit=10');
  pass('Parents: limit=10 honored', p2.body?.pagination?.limit === 10);
  const p3 = await api('GET', '/user-accounts?limit=10');
  pass('User Accounts: limit=10 honored', p3.body?.pagination?.limit === 10);
  const p4 = await api('GET', '/students?limit=200');
  pass('Students: limit>100 rejected', p4.status === 400);

  console.log('\n=== TESTS COMPLETE ===');
}

run().catch(e => console.error('Fatal:', e.message));
