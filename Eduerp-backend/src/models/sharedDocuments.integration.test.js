const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const { realpathSync } = require('node:fs');
const mysql = require('mysql2/promise');

const port = Number(process.env.EDUERP_ISOLATED_MYSQL_PORT);
const folder = process.env.EDUERP_ISOLATED_MYSQL_DIR;
const schema = process.env.EDUERP_STUDENT_OPERATIONS_FIXTURE;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPYsuAOAAQ8AjFCetFiAAAAAElFTkSuQmCC', 'base64');
const categories = ['photograph', 'identity_proof', 'marksheet'];

test('shared documents enforce admission, role scopes, verification and atomic attachment', { skip: !port || !folder || !schema }, async t => {
  assert.notEqual(port, 3306);
  assert.match(schema, /^academic_fixture_[a-f0-9]{32}$/);
  const pool = mysql.createPool({ host: '127.0.0.1', port, user: 'root', database: schema });
  t.after(() => pool.end());
  const [[instance]] = await pool.execute('SELECT @@datadir AS path,@@port AS port,DATABASE() AS name');
  assert.equal(realpathSync(instance.path), realpathSync(folder));
  assert.match(instance.path, /eduerp-academic-mysql-/);
  assert.equal(instance.port, port);
  assert.equal(instance.name, schema);
  const [[tables]] = await pool.execute("SELECT COUNT(*) total FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('document_drafts','shared_documents')");
  assert.equal(tables.total, 2, 'Migration 101 must already be applied to isolated MySQL.');
  require.cache[require.resolve('../config/db')] = { exports: pool };
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.FRONTEND_ORIGIN = 'http://localhost:4200';
  const session = require('../middleware/session');
  async function loginAs(id, role) {
    let cookie;
    await session.create({ id, role }, { cookie: (key, value) => { cookie = key + '=' + value; } });
    assert.ok(cookie);
    return cookie;
  }
  const admin = await loginAs(1, 'admin');
  const student = await loginAs(2, 'student');
  const server = require('../app').listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const authHeaders = { Origin: 'http://localhost:4200' };
  async function call(path, expected, { method = 'GET', body, cookie = admin, headers = {}, binary = false } = {}) {
    const result = await fetch('http://127.0.0.1:' + server.address().port + '/api' + path, {
      method, headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: Buffer.isBuffer(body) || body === undefined ? body : JSON.stringify(body),
    });
    if (result.status !== expected) assert.fail(method + ' ' + path + ' got ' + result.status + ', expected ' + expected + ' ' + await result.text());
    return binary ? result : result.json();
  }
  const run = randomBytes(5).toString('hex');
  const phone = () => '9' + BigInt('0x' + randomBytes(5).toString('hex')).toString().padStart(13, '0');
  const info = {
    full_name: 'Test admitted student', date_of_birth: '2004-03-09', gender: 'Not specified', email: run + '@example.test', mobile: phone(),
    current_address: 'Test current address', permanent_address: 'Test permanent address', guardian_name: 'Nominated contact',
    guardian_relationship: 'Nominated contact', guardian_email: run + '-guardian@example.test', guardian_mobile: phone(),
    emergency_contact_name: 'Test emergency contact', emergency_contact_mobile: phone(), entry_type: 'standard',
  };
  const academic = { department_id: 1, course_id: 1, academic_year_id: 1, semester_id: 1, section_id: 1,
    curriculum_id: 1, admission_date: '2030-03-05' };
  const post = (path, status, body, cookie) => call(path, status, { method: 'POST', body, cookie });
  const adminDraft = (await post('/documents/drafts', 201, {})).data.id;
  const upload = (path, category, bytes = png, options = {}) => call(path + '&category=' + category + '&filename=' + run + '.png', options.status ?? 201, {
    method: 'POST', body: bytes, cookie: options.cookie, headers: { 'Content-Type': 'image/png', ...options.headers },
  });
  const adminUpload = '/documents?owner_type=draft&owner_id=' + adminDraft;
  await post('/students', 422, { ...info, ...academic, guardian_email: null, document_draft_id: adminDraft });
  await post('/students', 422, { ...info, ...academic });
  const oversized = await upload(adminUpload, 'photograph', Buffer.alloc(10 * 1024 * 1024 + 1), { status: 413 });
  assert.match(oversized.message, /large|maximum/i);
  await upload(adminUpload, 'photograph', Buffer.from('invalid png'), { status: 422 });
  const fileIds = [];
  for (const category of categories) fileIds.push((await upload(adminUpload, category)).data.id);
  await post('/students', 422, { ...info, ...academic, document_draft_id: adminDraft });
  const row = { ...info, ...academic, document_draft_id: adminDraft };
  const preview = await post('/students/imports/validate', 200, { rows: [row, { ...row, guardian_name: '' }] });
  assert.deepEqual(preview.data.map(result => result.valid), [false,false]);
  const bulk = await post('/students/imports', 201, { file_name: 'fixture.csv', rows: [row], operation_id: randomUUID() });
  assert.equal(bulk.data.imported_rows, 0);

  await post('/documents/' + fileIds[0] + '/reject', 400, {});
  await post('/documents/' + fileIds[0] + '/reject', 200, { reason: 'Replace illegible photograph.' });
  await post('/students', 422, { ...row });
  const replacement = (await call('/documents/' + fileIds[0] + '/replace?filename=replacement.png', 201,
    { method: 'POST', body: png, headers: { 'Content-Type': 'image/png' } })).data.id;
  await post('/documents/' + replacement + '/verify', 200, {});
  for (const id of fileIds.slice(1)) await post('/documents/' + id + '/verify', 200, {});
  const version = (await call('/documents/' + replacement + '/history', 200)).data;
  assert.deepEqual(version.versions.map(value => value.id), [replacement, fileIds[0]]);
  const [[original]] = await pool.execute('SELECT storage_key FROM shared_documents WHERE id=?', [replacement]);
  await post('/students', 422, { ...row, curriculum_id: 999999 });
  const [[rolledBack]] = await pool.execute('SELECT draft_id,student_id FROM shared_documents WHERE id=?', [replacement]);
  assert.equal(rolledBack.draft_id, adminDraft);
  assert.equal(rolledBack.student_id, null);
  await post('/students', 422, { ...row, entry_type: 'transfer' });
  await post('/students', 422, { ...row, entry_type: 'external_board' });
  const admitted = (await post('/students', 201, row)).data;
  // Standalone uploads use the existing student owner directly, without an admission draft.
  const standalonePath = '/documents?owner_type=student&owner_id=' + admitted.id;
  const standalone=[];
  for (let i=0;i<3;i++) standalone.push((await upload(standalonePath,'supporting')).data.id);
  const firstPage=(await call(standalonePath+'&category=supporting&limit=2&page=1',200)).data;
  const secondPage=(await call(standalonePath+'&category=supporting&limit=2&page=2',200)).data;
  assert.equal(firstPage.pagination.total,3);
  assert.equal(firstPage.data.length,2);
  assert.equal(secondPage.data.length,1);
  assert.notEqual(firstPage.data[0].id,secondPage.data[0].id);
  await post('/documents/'+standalone[0]+'/verify',200,{});
  await post('/documents/'+standalone[1]+'/reject',400,{});
  await post('/documents/'+standalone[1]+'/reject',200,{reason:'Unreadable document'});
  await post('/documents/'+standalone[2]+'/archive',403,{},student);
  await post('/documents/'+standalone[2]+'/archive',200,{});
  const [[archived]]=await pool.execute('SELECT status,student_id FROM shared_documents WHERE id=?',[standalone[2]]);
  assert.equal(archived.status,'archived');
  assert.equal(archived.student_id,admitted.id);
  const [[auditRecord]]=await pool.execute("SELECT COUNT(*) AS total FROM activity_log WHERE module='document-management' AND entity_id=? AND action='archived'",[standalone[2]]);
  assert.equal(auditRecord.total,1);
  const [[attached]] = await pool.execute('SELECT student_id,draft_id,storage_key FROM shared_documents WHERE id=?', [replacement]);
  assert.equal(attached.student_id, admitted.id);
  assert.equal(attached.draft_id, null);
  assert.equal(attached.storage_key, original.storage_key);
  await call('/documents/' + replacement + '/download', 404, { cookie: student });
  await call('/documents/' + replacement, 401, { cookie: '' });
  const download = await call('/documents/' + replacement + '/download', 200, { binary: true });
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
  assert.match(download.headers.get('content-disposition'), /attachment/);
  const verified = await post('/documents/' + replacement + '/verify', 409, {});
  assert.ok(verified.message);

  const activationCode = randomBytes(32).toString('hex');
  await call('/auth/activation-codes', 201, { method: 'POST', headers: authHeaders, body: {
    role: 'student', identifier: admitted.student_id, activationCode } });
  await call('/auth/activate', 201, { method: 'POST', headers: authHeaders, cookie: '', body: {
    role: 'student', identifier: admitted.student_id, activationCode, password: 'Temporary-test-password!' } });
  const [[newUser]] = await pool.execute('SELECT u.id FROM users u WHERE u.identity_id=?', [admitted.identity_id]);
  const admittedCookie = await loginAs(newUser.id, 'student');
  const notifications = await call('/student-portal/notifications', 200, { cookie: admittedCookie });
  assert.deepEqual(notifications.data.map(event => event.type).sort(), ['activation','admission']);
  await call('/student-portal/notifications', 403);
  await call('/documents/' + replacement + '/preview', 200, { binary: true, cookie: admittedCookie });
  await call('/documents/' + fileIds[0], 404, { cookie: admittedCookie });

  const [[anotherChild]] = await pool.execute('SELECT identity_id FROM students WHERE id=1');
  const parentEmail = run + '-parent@example.test';
  const parent = (await post('/parents', 201, {
    full_name: 'Fixture parent', email: parentEmail, student_identity_ids: [anotherChild.identity_id],
  })).data;
  const parentCode = randomBytes(32).toString('hex');
  await call('/auth/activation-codes', 201, { method: 'POST', headers: authHeaders, body: {
    role: 'parent', identifier: parentEmail, activationCode: parentCode } });
  await call('/auth/activate', 201, { method: 'POST', headers: authHeaders, cookie: '', body: {
    role: 'parent', identifier: parentEmail, activationCode: parentCode, password: 'Temporary-parent-password!' } });
  const [[parentUser]] = await pool.execute(`SELECT u.id FROM parents p JOIN users u ON u.identity_id=p.identity_id WHERE p.id=?`, [parent.id]);
  const parentCookie = await loginAs(parentUser.id, 'parent');
  await call('/documents/' + replacement, 404, { cookie: parentCookie });
  await post('/parents/' + parent.id + '/link-student', 200, { student_identity_id: admitted.identity_id, verify_existing: true });
  await call('/documents/' + replacement, 404, { cookie: parentCookie });
  await call('/documents/' + replacement + '/access', 200, { method: 'PATCH', body: { share_with_parent: true, faculty_user_id: null } });
  await call('/documents/' + replacement, 200, { cookie: parentCookie });

  const [[faculty]] = await pool.execute(`SELECT u.id FROM users u JOIN institutional_identities i ON i.id=u.identity_id JOIN roles r ON r.id=i.role_id
    JOIN faculty f ON f.identity_id=i.id
    WHERE r.name='faculty' AND u.activated_at IS NOT NULL AND u.status='active' AND i.status='active'
      AND f.status='active' AND f.employment_status='active' LIMIT 1`);
  assert.ok(faculty, 'Isolated fixture needs an activated faculty account.');
  const facultyCookie = await loginAs(faculty.id, 'faculty');
  await call('/documents/' + replacement, 404, { cookie: facultyCookie });
  await call('/documents/' + replacement + '/access', 200, { method: 'PATCH', body: { share_with_parent: true, faculty_user_id: faculty.id } });
  await call('/documents/' + replacement, 200, { cookie: facultyCookie });

  const draft = (await post('/documents/public/drafts', 201, {}, '')).data;
  const headers = { 'X-Document-Draft': draft.token };
  await call('/documents/public/drafts/' + draft.id + '/completion', 404, { cookie: '', headers: { 'X-Document-Draft': 'A'.repeat(43) } });
  const publicUpload = '/documents/public/drafts/' + draft.id + '/files?';
  const pending = [];
  for (const category of categories) pending.push((await upload(publicUpload, category, png, { headers, cookie: '' })).data.id);
  await call('/documents/public/drafts/' + draft.id + '/files/' + pending[0] + '/download', 404,
    { cookie: '', headers: { 'X-Document-Draft': 'A'.repeat(43) } });
  const publicDownload = await call('/documents/public/drafts/' + draft.id + '/files/' + pending[0] + '/download', 200,
    { cookie: '', headers, binary: true });
  assert.deepEqual(Buffer.from(await publicDownload.arrayBuffer()), png);
  const [[semester]] = await pool.execute('SELECT semester_number FROM semesters WHERE id=1');
  if (semester.semester_number !== 1) {
    await pool.execute('UPDATE semesters SET semester_number=1 WHERE id=1');
    try { await publicApplication(); }
    finally { await pool.execute('UPDATE semesters SET semester_number=? WHERE id=1', [semester.semester_number]); }
  } else {
    await publicApplication();
  }

  async function publicApplication() {
    const application = { ...info, email: run + '-public@example.test', mobile: phone(), course_id: 1, academic_year_id: 1,
      document_draft_id: draft.id, document_draft_token: draft.token };
    const result = (await post('/admissions/applications', 201, application, '')).data;
    await post('/admissions/applications', 409, application, '');
    await call('/documents/public/drafts/' + draft.id + '/completion', 404, { cookie: '', headers });
    const request = (await call('/students/admission-requests?search=' + result.application_number, 200)).data[0];
    await post('/students/admission-requests/' + request.id + '/approve', 422, { section_id: 1 });
    for (const id of pending) await post('/documents/' + id + '/verify', 200, {});
    const tracked = await post('/admissions/track', 200, result, '');
    assert.equal(tracked.data.status, 'documents_verified');
    const approved = await post('/students/admission-requests/' + request.id + '/approve', 200, { section_id: 1 });
    assert.equal(approved.data.status, 'approved');
    assert.equal((await post('/admissions/track', 200, result, '')).data.activation_status, 'awaiting_code');
    const approvedStudent = (await call('/students/' + approved.data.student_id, 200)).data;
    const code = randomBytes(32).toString('hex');
    await call('/auth/activation-codes', 201, { method: 'POST', headers: authHeaders,
      body: { role: 'student', identifier: approvedStudent.student_id, activationCode: code } });
    const activationNotice = (await post('/admissions/track', 200, result, '')).data;
    assert.equal(activationNotice.activation_status, 'code_issued');
    assert.ok(!JSON.stringify(activationNotice).includes(code));
    const [[count]] = await pool.execute('SELECT COUNT(*) AS total FROM shared_documents WHERE student_id=?', [approved.data.student_id]);
    assert.equal(count.total, 3);
  }

  const [[legacy]] = await pool.execute('SELECT id FROM students WHERE id=1');
  assert.ok(legacy);
  await call('/students/' + legacy.id, 200);
  const [[orphan]] = await pool.execute('SELECT COUNT(*) AS total FROM document_drafts WHERE id=?', [adminDraft]);
  assert.equal(orphan.total, 0);

  if (process.env.EDUERP_AUDIT_METADATA === '1') {
    const audit = (await call('/activity-log?module=document-management&limit=100', 200)).data;
    assert.ok(audit.some(event => event.performed_by == null && event.action === 'created'));
    assert.ok(audit.some(event => event.performed_by === 1 && event.action === 'updated' && event.description === 'Document verified.'));
    const permissions = (await call('/activity-log?module=document-management&category=security', 200)).data;
    assert.ok(permissions.some(event => event.entity_id === replacement && event.description === 'Document access permissions updated.'));
  }
  if (process.env.EDUERP_LIFECYCLE === '1') {
    const path = '/academic-progression/students/' + admitted.id;
    const before = (await call(path, 200)).data;
    const [section] = await pool.execute('INSERT INTO sections (name,course_id,academic_year_id,semester_id) VALUES (?,?,?,?)',
      ['Transfer-' + run, academic.course_id, academic.academic_year_id, academic.semester_id]);
    const transfer = { ...academic, action: 'transfer', source_period_id: before.periods[0].id, section_id: section.insertId,
      operation_key: randomUUID(), reason: 'Change of academic placement.' };
    await post(path + '/enrollment', 403, transfer, facultyCookie);
    await post(path + '/enrollment', 422, { ...transfer, curriculum_id: 999999 });
    assert.equal((await call(path, 200)).data.periods[0].closed_at, null);
    await pool.execute('UPDATE students SET section_id=? WHERE id=?', [section.insertId, admitted.id]);
    const inconsistent = await post(path + '/enrollment', 409, transfer);
    assert.match(inconsistent.message, /do not match/);
    assert.equal((await call(path, 200)).data.periods[0].closed_at, null);
    await pool.execute('UPDATE students SET section_id=? WHERE id=?', [academic.section_id, admitted.id]);
    const moved = (await post(path + '/enrollment', 200, transfer)).data;
    assert.equal((await post(path + '/enrollment', 200, transfer)).data.id, moved.id);
    const after = (await call(path, 200)).data;
    assert.equal(after.periods[0].section_name, 'Transfer-' + run);
    assert.ok(after.periods.find(period => period.id === before.periods[0].id).closed_at);
    assert.equal(after.history[0].action, 'transfer');
    const withdraw = { action: 'withdraw', source_period_id: after.periods[0].id, operation_key: randomUUID(), reason: 'Student request.' };
    await post(path + '/enrollment', 409, { ...withdraw, source_period_id: before.periods[0].id });
    await post(path + '/enrollment', 200, withdraw);
    assert.equal((await post(path + '/enrollment', 200, withdraw)).data.repeated, true);
    const withdrawn = (await call(path, 200)).data;
    assert.equal(withdrawn.enrollment_status, 'withdrawn');
    assert.ok(withdrawn.periods.every(period => period.closed_at));
    assert.equal(withdrawn.history[0].evidence.reason, withdraw.reason);
    await call('/documents/' + replacement, 200, { cookie: admittedCookie });
    const lifecycleAudit = (await call('/activity-log?module=students&search=withdrawn', 200)).data.find(event => event.entity_id === admitted.id);
    assert.deepEqual(lifecycleAudit.updated_values, { status: 'withdrawn' });
  }
});
