const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, realpathSync } = require('node:fs');
const { join } = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const mysql = require('mysql2/promise');

const port = Number(process.env.EDUERP_ISOLATED_MYSQL_PORT);
const folder = process.env.EDUERP_ISOLATED_MYSQL_DIR;
const schema = process.env.EDUERP_STUDENT_OPERATIONS_FIXTURE;

test('student operations use authorized, persisted MySQL workflows', { skip: !port || !folder || !schema }, async t => {
  assert.notEqual(port, 3306);
  assert.match(schema, /^academic_fixture_[a-f0-9]{32}$/);
  const connection = { host: '127.0.0.1', port, user: 'root', database: schema };
  const control = await mysql.createConnection({ ...connection, multipleStatements: true });
  t.after(() => control.end());
  const [[instance]] = await control.query('SELECT @@datadir AS folder, @@port AS port, DATABASE() AS schema_name');
  assert.match(instance.folder, /eduerp-academic-mysql-/);
  assert.equal(realpathSync(instance.folder), realpathSync(folder));
  assert.equal(instance.port, port);
  assert.equal(instance.schema_name, schema);
  const [[tables]] = await control.execute(`SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema=?
    AND table_name IN ('student_admission_requests','student_import_batches','student_report_runs')`, [schema]);
  if (tables.total === 0) {
    await control.query(readFileSync(join(__dirname, '../../database/migrations/099_student_admissions_operations.sql'), 'utf8'));
  } else {
    assert.equal(tables.total, 3, 'Unexpected partial migration in isolated fixture');
  }

  const pool = mysql.createPool(connection);
  t.after(() => pool.end());
  const config = require.resolve('../config/db');
  require.cache[config] = { exports: pool };
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const sessions = require('../middleware/session');
  async function session(id, role) {
    let cookie;
    await sessions.create({ id, role }, { cookie: (name, value) => { cookie = name + '=' + value; } });
    return cookie;
  }
  const cookies = { admin: await session(1, 'admin'), student: await session(2, 'student') };
  const server = require('../app').listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  async function request(method, path, status, body, role = 'admin') {
    const headers = { 'Content-Type': 'application/json' };
    if (cookies[role]) headers.cookie = cookies[role];
    const endpoint = path.startsWith('/activity-log') || path.startsWith('/admissions/') ? '/api' + path : '/api/students' + path;
    const response = await fetch('http://127.0.0.1:' + server.address().port + endpoint, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body)
    });
    const result = await response.json();
    assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(result));
    return result;
  }

  const run = 'qa-' + randomBytes(5).toString('hex');
  const email = tag => run + '-' + tag + '@example.test';
  const phone = () => '9' + BigInt('0x' + randomBytes(5).toString('hex')).toString().padStart(13, '0');
  const placement = { department_id: 1, semester_id: 1, section_id: 1, admission_date: '2030-01-04', curriculum_id: 1,
    date_of_birth: '2005-04-01', gender: 'Not specified', guardian_name: 'Fixture guardian', guardian_relationship: 'Guardian',
    guardian_email: email('guardian'), guardian_mobile: phone(), emergency_contact_name: 'Fixture contact',
    emergency_contact_mobile: phone(), current_address: 'Address', permanent_address: 'Address', entry_type: 'standard' };
  const documents = require('./sharedDocuments.model');
  const actor = { id: 1, name: 'Fixture admin', role: 'admin' };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPYsuAOAAQ8AjFCetFiAAAAAElFTkSuQmCC', 'base64');
  async function verifiedDocuments(owner) {
    for (const category of documents.required()) {
      const file = documents.fileData('fixture.png', 'image/png', png, category);
      const id = await documents.upload(owner, file, category, actor);
      await documents.manage(actor, id, 'verified');
    }
  }
  async function addRequest(tag, status, contact = email(tag)) {
    const [row] = await control.execute(`INSERT INTO student_admission_requests
      (application_number,full_name,email,mobile,course_id,academic_year_id,placement,status) VALUES (?,?,?,?,1,1,?,?)`,
    [run + '-' + tag, 'Fixture ' + tag, contact, phone(), JSON.stringify(placement), status]);
    return row.insertId;
  }
  const approval = await addRequest('approve', 'documents_verified');
  await verifiedDocuments({ type: 'application', id: approval });
  const rejection = await addRequest('reject', 'pending_review');
  await request('GET', '/admission-requests', 401, undefined, 'anonymous');
  await request('GET', '/admission-requests', 403, undefined, 'student');
  await request('POST', '/admission-requests/' + approval + '/approve', 403, {}, 'student');
  const filtered = await request('GET', '/admission-requests?search=' + run + '&course_id=1&academic_year_id=1&status=documents_verified&limit=1', 200);
  assert.equal(filtered.pagination.total, 1);
  assert.equal(filtered.statusCounts.pending_review, 1);
  assert.equal(filtered.data[0].id, approval);
  const second = await request('GET', '/admission-requests?search=' + run + '&sortOrder=asc&page=2&limit=1', 200);
  assert.equal(second.pagination.totalPages, 2);
  assert.equal(second.data[0].id, rejection);
  const approvalPath = '/admission-requests/' + approval + '/approve';
  const approved = (await request('POST', approvalPath, 200, {})).data;
  assert.equal((await request('POST', approvalPath, 200, {})).data.student_id, approved.student_id);
  const [[bound]] = await control.execute('SELECT curriculum_id FROM student_enrollment_periods WHERE student_id=?', [approved.student_id]);
  assert.equal(bound.curriculum_id, 1);
  const duplicate = await addRequest('duplicate', 'pending_review', email('approve'));
  await request('POST', '/admission-requests/' + duplicate + '/approve', 422, {});
  const rejectionPath = '/admission-requests/' + rejection + '/reject';
  await request('POST', rejectionPath, 400, { reason: '   ' });
  await request('POST', rejectionPath, 200, { reason: 'Fixture eligibility decision' });
  await request('POST', '/admission-requests/' + rejection + '/approve', 409, {});
  const [[decision]] = await control.execute('SELECT status,rejection_reason FROM student_admission_requests WHERE id=?', [rejection]);
  assert.deepEqual(decision, { status: 'rejected', rejection_reason: 'Fixture eligibility decision' });

  const batchDraft = await documents.createDraft(actor);
  await verifiedDocuments({ type: 'draft', id: batchDraft.id });
  const valid = { ...placement, course_id: 1, academic_year_id: 1, full_name: 'Fixture Import', email: email('import'), mobile: phone(), document_draft_id: batchDraft.id };
  const rows = [valid, { ...valid, email: email('approve') }, { ...valid, section_id: 2, email: email('invalid') }, valid];
  const preview = await request('POST', '/imports/validate', 200, { rows });
  assert.deepEqual(preview.data.map(row => row.valid), [true, false, false, false]);
  assert.match(preview.data[1].issue, /already uses/);
  assert.match(preview.data[3].issue, /Repeated/);
  const upload = { rows, file_name: run + '.csv', operation_id: randomUUID() };
  const imported = (await request('POST', '/imports', 201, upload)).data;
  assert.equal(imported.imported_rows, 1);
  assert.equal(imported.failed_rows, 3);
  assert.equal((await request('POST', '/imports', 200, upload)).data.id, imported.id);
  await request('POST', '/imports', 409, { ...upload, file_name: 'other.csv' });
  const history = await request('GET', '/imports?limit=1', 200);
  assert.deepEqual(history.data[0].row_results, imported.row_results);
  const [[unique]] = await control.execute('SELECT COUNT(*) AS total FROM institutional_identities WHERE email IN (?,?)', [email('approve'), email('import')]);
  assert.equal(unique.total, 2);
  const directory = await request('GET', '?search=' + run + '&course_id=1&academic_year_id=1&status=active&enrollment_status=enrolled', 200);
  assert.equal(directory.pagination.total, 2);

  const filters = { course_id: 1, academic_year_id: 1 };
  const reportPath = '/reports/program-enrollment';
  const live = (await request('POST', reportPath, 200, filters)).data;
  assert.equal(live.id, undefined);
  assert.equal(live.rows.length, 1);
  assert.ok(Number(live.rows[0].enrolled) >= 2);
  const program = (await request('POST', reportPath, 200, { ...filters, save: true })).data;
  assert.deepEqual(program.rows, live.rows);
  const years = (await request('POST', '/reports/academic-year-comparison', 200, { ...filters, save: true })).data;
  assert.equal(years.rows.length, 1);
  assert.equal(years.rows[0].academic_year_id, 1);
  assert.ok(Number(years.rows[0].admissions) >= 2);
  const recent = await request('GET', '/reports/recent?limit=2', 200);
  assert.deepEqual(recent.data.map(row => row.id), [years.id, program.id]);
  assert.deepEqual(recent.data[0].rows, years.rows);
  const [[audit]] = await control.execute(`SELECT COUNT(*) AS total FROM activity_log WHERE module='students'
    AND entity_label IN (?,?,?,?,?)`, [run + '-approve', run + '-reject', 'Student import #' + imported.id,
    'Student report #' + program.id, 'Student report #' + years.id]);
  assert.equal(audit.total, 5);
  const log = await request('GET', '/activity-log?module=students&search=' + run, 200);
  assert.ok(log.data.some(row => row.entity_label === run + '-reject'));
});
