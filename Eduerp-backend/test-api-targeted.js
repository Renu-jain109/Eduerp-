// Targeted live API tests with verified FK combinations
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
let pass = 0, fail = 0;

function check(label, cond, detail) {
  if (cond) { console.log('  PASS:', label); pass++; }
  else { console.error('  FAIL:', label, detail !== undefined ? JSON.stringify(detail).substring(0, 120) : ''); fail++; }
}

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

async function run() {
  // ===== AUTH =====
  console.log('\n=== AUTHENTICATION ===');
  const login = await api('POST', '/auth/login', {
    role: 'admin',
    identifier: 'test-api-a6de1d33@example.invalid',
    password: 'TestAdmin@9999'
  });
  check('Admin login 200', login.status === 200, login.body);
  check('Login returns success', login.body?.success === true);
  const setCookie = login.headers['set-cookie'];
  if (setCookie) {
    sessionCookie = Array.isArray(setCookie) ? setCookie.map(c => c.split(';')[0]).join('; ') : setCookie.split(';')[0];
    console.log('  Session obtained');
  }

  // ===== USER ACCOUNTS =====
  console.log('\n=== USER ACCOUNTS ===');

  const ua1 = await api('GET', '/user-accounts');
  check('GET /user-accounts 200', ua1.status === 200);
  check('Has success:true', ua1.body?.success === true);
  check('Has pagination', typeof ua1.body?.pagination?.total === 'number');
  check('Default limit=10', ua1.body?.pagination?.limit === 10, ua1.body?.pagination);
  check('No password_hash', !JSON.stringify(ua1.body).includes('password_hash'));
  check('No code_hash', !JSON.stringify(ua1.body).includes('code_hash'));

  const me = await api('GET', '/user-accounts/me/identity');
  check('GET /me/identity 200', me.status === 200);
  check('me/identity returns identity_id', typeof me.body?.data?.identity_id === 'number', me.body);
  const myIdentityId = me.body?.data?.identity_id;

  // Self-suspend guard
  if (myIdentityId) {
    const selfSuspend = await api('POST', `/user-accounts/${myIdentityId}/suspend`);
    check('Self-suspend blocked (400)', selfSuspend.status === 400, selfSuspend.body);
  }

  // Reactivate-active guard
  const activeAcc = (ua1.body?.data || []).find(a => a.account_status === 'active' && a.identity_id !== myIdentityId);
  if (activeAcc) {
    const reactiveActive = await api('POST', `/user-accounts/${activeAcc.identity_id}/reactivate`);
    check('Reactivate non-suspended blocked (400)', reactiveActive.status === 400, reactiveActive.body);
  }

  // Find a no_account identity for activation code test
  // Check page 2+ since page 1 may be all admins
  const ua2 = await api('GET', '/user-accounts?account_status=no_account&limit=10');
  const noAcct = ua2.body?.data?.[0];
  if (noAcct) {
    const genCode = await api('POST', `/user-accounts/${noAcct.identity_id}/generate-activation-code`);
    check('Generate activation code 200/201', [200, 201].includes(genCode.status), genCode.body);
    const codeValue = genCode.body?.data?.plainCode || genCode.body?.data?.activationCode || genCode.body?.plainCode;
    check('Plain code returned (64-char hex)', typeof codeValue === 'string' && /^[a-f0-9]{64}$/.test(codeValue), codeValue);
    check('No hash in code response', !JSON.stringify(genCode.body).includes('code_hash'));
    // Try generating again for already-active should not error (pending is OK to regen)
  } else {
    console.log('  SKIP: generate-activation-code (no no_account identities)');
  }

  // Filter + sort
  const uaRole = await api('GET', '/user-accounts?role=admin&sortBy=full_name&sortOrder=asc');
  check('Filter role=admin, sort full_name', uaRole.status === 200);
  check('Filtered results all admin', (uaRole.body?.data || []).every(a => a.role === 'admin'));

  // GET by identity_id
  if (myIdentityId) {
    const uaById = await api('GET', `/user-accounts/${myIdentityId}`);
    check('GET /user-accounts/:id 200', uaById.status === 200);
    check('Detail has account_status', typeof uaById.body?.data?.account_status === 'string');
  }

  // ===== STUDENTS =====
  console.log('\n=== STUDENTS ===');
  // Using verified compatible combination: dept=5, course=1, ay=5, sem=2
  const DEPT_ID = 5, COURSE_ID = 1, AY_ID = 5, SEM_ID = 2;

  const st1 = await api('GET', '/students');
  check('GET /students 200', st1.status === 200);
  check('Has pagination', typeof st1.body?.pagination?.total === 'number');
  check('Default limit=10', st1.body?.pagination?.limit === 10, st1.body?.pagination);

  const ts = Date.now();
  const createPayload = {
    full_name: 'API Test Student ' + ts,
    email: `apistudent${ts}@example.invalid`,
    mobile: '9900000001',
    department_id: DEPT_ID,
    course_id: COURSE_ID,
    academic_year_id: AY_ID,
    semester_id: SEM_ID,
    admission_date: '2024-06-15',
    enrollment_status: 'enrolled'
  };

  const createSt = await api('POST', '/students', createPayload);
  check('POST /students 201', createSt.status === 201, createSt.body?.message);
  const stuData = createSt.body?.data;
  check('Student has student_id', typeof stuData?.student_id === 'string', stuData);
  check('Student ID format STU+year+seq', /^STU\d{4}\d{3,}$/.test(stuData?.student_id || ''), stuData?.student_id);
  check('Student ID uses admission year 2024', (stuData?.student_id || '').startsWith('STU2024'), stuData?.student_id);
  check('enrollment_status=enrolled', stuData?.enrollment_status === 'enrolled');
  check('status=active', stuData?.status === 'active');

  const newStuId = stuData?.id;
  if (newStuId) {
    // GET by ID
    const getSt = await api('GET', `/students/${newStuId}`);
    check('GET /students/:id 200', getSt.status === 200);
    check('Detail full_name correct', getSt.body?.data?.full_name === createPayload.full_name);
    check('Detail has department_name', typeof getSt.body?.data?.department_name === 'string');
    check('Detail has course_name', typeof getSt.body?.data?.course_name === 'string');
    check('Detail has has_account field', getSt.body?.data?.has_account !== undefined);

    // Update
    const updateSt = await api('PATCH', `/students/${newStuId}`, { full_name: 'API Test Student Updated', enrollment_status: 'enrolled' });
    check('PATCH /students/:id 200', updateSt.status === 200, updateSt.body?.message);
    check('Updated full_name reflected', updateSt.body?.data?.full_name === 'API Test Student Updated');

    // Archive
    const archiveSt = await api('POST', `/students/${newStuId}/archive`);
    check('Archive student 200', archiveSt.status === 200, archiveSt.body);

    // Verify archived (status=inactive)
    const archivedSt = await api('GET', `/students/${newStuId}`);
    check('Status=inactive after archive', archivedSt.body?.data?.status === 'inactive');

    // Restore
    const restoreSt = await api('POST', `/students/${newStuId}/restore`);
    check('Restore student 200', restoreSt.status === 200, restoreSt.body);

    // Verify restored
    const restoredSt = await api('GET', `/students/${newStuId}`);
    check('Status=active after restore', restoredSt.body?.data?.status === 'active');

    // Double-restore blocked
    const badRestore = await api('POST', `/students/${newStuId}/restore`);
    check('Double-restore returns 400', badRestore.status === 400);
  }

  // Incompatibility rejection
  const incompatCreate = await api('POST', '/students', { ...createPayload, department_id: 4, course_id: 1 }); // course 1 is dept 5
  check('Course/dept mismatch rejected 400', incompatCreate.status === 400, incompatCreate.body?.message);

  // Invalid admission_date
  const badDate = await api('POST', '/students', { ...createPayload, admission_date: 'not-a-date' });
  check('Invalid admission_date rejected 400', badDate.status === 400);

  // Missing required field
  const noName = await api('POST', '/students', { ...createPayload, full_name: '' });
  check('Empty full_name rejected 400', noName.status === 400);

  // sortBy allowlist
  const badSort = await api('GET', '/students?sortBy=hacked_field');
  check('Invalid sortBy rejected 400', badSort.status === 400);

  // Pagination
  const pg2 = await api('GET', '/students?page=2&limit=5');
  check('Page 2 request accepted 200', pg2.status === 200);
  check('Returned limit=5', pg2.body?.pagination?.limit === 5);
  const over = await api('GET', '/students?limit=101');
  check('Limit>100 rejected 400', over.status === 400);

  // ===== PARENTS =====
  console.log('\n=== PARENTS ===');

  const pa1 = await api('GET', '/parents');
  check('GET /parents 200', pa1.status === 200);
  check('Has pagination', typeof pa1.body?.pagination?.total === 'number');
  check('Default limit=10', pa1.body?.pagination?.limit === 10, pa1.body?.pagination);

  const ts2 = Date.now();
  const createParent = await api('POST', '/parents', {
    full_name: 'API Test Parent ' + ts2,
    email: `apiparent${ts2}@example.invalid`,
    mobile: '9900000002'
  });
  check('POST /parents 201', createParent.status === 201, createParent.body?.message);
  const parData = createParent.body?.data;
  check('Parent has parent_id', typeof parData?.parent_id === 'string', parData);
  check('Parent ID format PAR+year', /^PAR\d{4}\d{3,}$/.test(parData?.parent_id || ''), parData?.parent_id);
  check('status=active', parData?.status === 'active');

  const newParId = parData?.id;
  if (newParId) {
    // GET by ID
    const getPa = await api('GET', `/parents/${newParId}`);
    check('GET /parents/:id 200', getPa.status === 200);
    check('Detail has linked_student_list array', Array.isArray(getPa.body?.data?.linked_student_list));
    check('Detail full_name correct', getPa.body?.data?.full_name === createParent.body?.data?.full_name);

    // Update
    const updatePa = await api('PATCH', `/parents/${newParId}`, { full_name: 'API Test Parent Updated' });
    check('PATCH /parents/:id 200', updatePa.status === 200, updatePa.body?.message);

    // Link admin identity (not a student — should fail)
    if (myIdentityId) {
      const badLink = await api('POST', `/parents/${newParId}/link-student`, { student_identity_id: myIdentityId });
      check('Link non-student identity rejected', [400, 404, 422].includes(badLink.status), badLink.body);
    }

    // Link the new test student if it was created
    if (newStuId) {
      const stuIdentityId = stuData?.identity_id;
      if (stuIdentityId) {
        const linkSt = await api('POST', `/parents/${newParId}/link-student`, { student_identity_id: stuIdentityId });
        check('Link valid student identity 200', linkSt.status === 200, linkSt.body);

        // Duplicate link — 409 Conflict (correct per spec: prevent duplicate relationships)
        const dupLink = await api('POST', `/parents/${newParId}/link-student`, { student_identity_id: stuIdentityId });
        check('Duplicate link rejected 409', dupLink.status === 409, dupLink.body);

        // Verify link appears in detail
        const paDetail = await api('GET', `/parents/${newParId}`);
        const linked = paDetail.body?.data?.linked_student_list || [];
        check('Linked student appears in detail', linked.some(s => s.identity_id === stuIdentityId), linked);

        // Unlink
        const unlink = await api('DELETE', `/parents/${newParId}/unlink-student/${stuIdentityId}`);
        check('Unlink student 200', unlink.status === 200, unlink.body);

        // Verify unlinked
        const paDetail2 = await api('GET', `/parents/${newParId}`);
        const linked2 = paDetail2.body?.data?.linked_student_list || [];
        check('Student removed after unlink', !linked2.some(s => s.identity_id === stuIdentityId));
      }
    }

    // Archive
    const archivePa = await api('POST', `/parents/${newParId}/archive`);
    check('Archive parent 200', archivePa.status === 200, archivePa.body);

    // Verify archived
    const archivedPa = await api('GET', `/parents/${newParId}`);
    check('Status=inactive after archive', archivedPa.body?.data?.status === 'inactive');

    // Restore
    const restorePa = await api('POST', `/parents/${newParId}/restore`);
    check('Restore parent 200', restorePa.status === 200, restorePa.body);

    // Double-restore blocked
    const badRestore = await api('POST', `/parents/${newParId}/restore`);
    check('Double-restore blocked 400', badRestore.status === 400);
  }

  // Invalid sortBy
  const paBad = await api('GET', '/parents?sortBy=hack');
  check('Invalid parent sortBy rejected 400', paBad.status === 400);

  // ===== PAGINATION =====
  console.log('\n=== PAGINATION VERIFICATION ===');
  for (const [path, label] of [['/students', 'Students'], ['/parents', 'Parents'], ['/user-accounts', 'User Accounts']]) {
    const r = await api('GET', `${path}?limit=10`);
    check(`${label}: explicit limit=10 honored`, r.body?.pagination?.limit === 10, r.body?.pagination);
    const r2 = await api('GET', path);
    check(`${label}: default limit=10`, r2.body?.pagination?.limit === 10, r2.body?.pagination);
  }

  // ===== SUMMARY =====
  console.log(`\n=== RESULTS: ${pass} passed, ${fail} failed ===`);
  if (fail > 0) process.exitCode = 1;
}

run().catch(e => { console.error('Fatal:', e.message); process.exitCode = 1; });
