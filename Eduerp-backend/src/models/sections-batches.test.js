const {test,after}=require('node:test');const assert=require('node:assert/strict');const db=require('../config/db'),sections=require('./section.model'),batches=require('./batch.model');const original=db.getConnection.bind(db);
const department=require('./department.model'),semester=require('./semester.model'),year=require('./academicYear.model');
after(async()=>{db.getConnection=original;await db.end()});
function stub(results){const state={rolledBack:false,committed:false,queries:[]};db.getConnection=async()=>({beginTransaction:async()=>{},commit:async()=>{state.committed=true},rollback:async()=>{state.rolledBack=true},release:()=>{},execute:async(sql,params)=>{state.queries.push({sql,params});return [results.shift()]}});return state;}
test('section creation rejects a semester from a different course',async()=>{const state=stub([[{id:1,status:'active'}],[{id:2,status:'active'}],[{course_id:9,status:'active'}]]);await assert.rejects(sections.create({name:'A',course_id:1,academic_year_id:2,semester_id:3}),{status:400});assert.equal(state.rolledBack,true);assert.equal(state.committed,false)});
test('section creation rejects a duplicate within course, year and semester',async()=>{const state=stub([[{id:1,status:'active'}],[{id:2,status:'active'}],[{course_id:1,status:'active'}],[{id:5}]]);await assert.rejects(sections.create({name:'A',course_id:1,academic_year_id:2,semester_id:3}),{status:409});assert.deepEqual(state.queries[3].params,['A',1,2,3,0]);assert.equal(state.rolledBack,true)});
test('section archive rejects active batches',async()=>{const state=stub([[{id:1}],[{id:2}],[]]);await assert.rejects(sections.archive(1),{status:409});assert.equal(state.rolledBack,true)});

const sectionInput = { name: 'Section A', section_code: 'SEC-A', course_id: 1, academic_year_id: 2, semester_id: 3 };
const sectionReferences = () => [[{ department_id: 4, status: 'active' }], [{ status: 'active' }], [{ course_id: 1, status: 'active' }]];

test('section codes and capacity values are validated before writing', async () => {
  const { validationResult } = require('express-validator');
  const { createSectionValidator, updateSectionValidator } = require('../validators/section.validator');
  for (const [input, field] of [
    [{ section_code: undefined }, 'section_code'], [{ section_code: '  ' }, 'section_code'],
    [{ section_code: 'X'.repeat(41) }, 'section_code'], [{ max_capacity: 0 }, 'max_capacity'],
    [{ max_capacity: 12.5 }, 'max_capacity'], [{ max_capacity: 4294967296 }, 'max_capacity'],
    [{ coordinator_faculty_id: -1 }, 'coordinator_faculty_id'],
  ]) {
    const request = { body: { ...sectionInput, ...input } };
    await Promise.all(createSectionValidator.map(rule => rule.run(request)));
    assert(validationResult(request).array().some(error => error.path === field));
  }
  const legacyPatch = { params: { id: 7 }, body: { max_capacity: null, coordinator_faculty_id: null } };
  await Promise.all(updateSectionValidator.map(rule => rule.run(legacyPatch)));
  assert(validationResult(legacyPatch).isEmpty());
});

test('section creation rejects a coordinator outside the eligible course department', async () => {
  const state = stub([...sectionReferences(), []]);
  await assert.rejects(sections.create({ ...sectionInput, coordinator_faculty_id: 8 }), { status: 400 });
  assert.deepEqual(state.queries[3].params, [4, 8]);
  assert.match(state.queries[3].sql, /f\.employment_status = 'active' AND i\.status = 'active'/);
  assert(state.rolledBack);
});

test('section creation writes metadata and translates a unique-code collision', async () => {
  const state = stub([...sectionReferences(), [{ id: 8 }], [], { insertId: 7 }]);
  assert.deepEqual(await sections.create({ ...sectionInput, coordinator_faculty_id: 8, max_capacity: 30 }), { insertId: 7 });
  assert.deepEqual(state.queries[5].params, ['Section A', 1, 2, 3, 'active', 'SEC-A', 8, 30]);
  assert(state.committed);

  const duplicate = stub([...sectionReferences(), []]);
  const execute = db.getConnection;
  db.getConnection = async () => {
    const connection = await execute();
    const run = connection.execute;
    connection.execute = async (sql, params) => {
      if (sql.startsWith('INSERT')) throw Object.assign(new Error('Duplicate entry for uq_sections_section_code'), { code: 'ER_DUP_ENTRY' });
      return run(sql, params);
    };
    return connection;
  };
  await assert.rejects(sections.create(sectionInput), { status: 409, message: 'A section with this code already exists.' });
  assert(duplicate.rolledBack);
});

test('section updates preserve null legacy metadata and reuse deactivation constraints', async () => {
  const legacy = { ...sectionInput, section_code: null, coordinator_faculty_id: null, max_capacity: null, status: 'active' };
  const state = stub([[legacy], ...sectionReferences(), [], {}]);
  await sections.update(7, { name: 'Renamed' });
  assert.deepEqual(state.queries.at(-1).params, ['Renamed', 1, 2, 3, 'active', null, null, null, 7]);
  assert(state.committed);

  const blocked = stub([[legacy], ...sectionReferences(), [], [{ id: 9 }], []]);
  await assert.rejects(sections.update(7, { status: 'inactive' }), { status: 409 });
  assert(blocked.rolledBack);
});

test('section API list, detail, create and update use the same enriched database projection', async t => {
  const controller = require('../controllers/section.controller');
  const row = { id: 7, ...sectionInput, linked_batches: 2, enrolled_students: 3, coordinator_name: null, max_capacity: null };
  const queries = [];
  t.mock.method(db, 'execute', async (sql, params) => {
    queries.push({ sql, params });
    return [[sql.startsWith('SELECT COUNT(*) AS total') ? { total: 1 } : row]];
  });
  t.mock.method(sections, 'create', async () => ({ insertId: 7 }));
  t.mock.method(sections, 'update', async () => {});
  for (const [handler, status, expected] of [
    ['list', 200, [row]], ['getById', 200, row], ['create', 201, row], ['update', 200, row],
  ]) {
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; },
    };
    await controller[handler]({ query: { search: 'SEC' }, params: { id: 7 }, body: sectionInput }, response);
    assert.equal(response.statusCode, status);
    assert.deepEqual(response.body.data, expected);
  }
  assert.deepEqual(queries[0].params, ['%SEC%', '%SEC%', 10, 0]);
  assert.deepEqual(queries[1].params, ['%SEC%', '%SEC%']);
  for (const { sql } of [queries[0], ...queries.slice(2)]) {
    assert.match(sql, /COUNT\(\*\) FROM batches b WHERE b\.section_id = s\.id/);
    assert.match(sql, /st\.section_id = s\.id AND st\.status = 'active' AND st\.enrollment_status = 'enrolled'/);
  }
});
test('batch archive rejects active students',async()=>{const state=stub([[{id:1}],[{id:2}]]);await assert.rejects(batches.archive(1),{status:409});assert.equal(state.rolledBack,true)});
test('batch restore rejects an inactive section',async()=>{const state=stub([[{section_id:1}],[]]);await assert.rejects(batches.restore(2),{status:400});assert.equal(state.rolledBack,true)});
test('department archive rejects active subjects',async()=>{const state=stub([[{id:1}],[],[{id:2}]]);assert.equal(await department.archive(1),'dependent');assert.equal(state.rolledBack,true)});
test('semester archive rejects active curriculum mappings',async()=>{const state=stub([[{course_id:1,status:'active'}],[],[{id:3}]]);await assert.rejects(semester.changeStatus(1,'inactive'),{code:'CONFLICT'});assert.equal(state.rolledBack,true)});
test('academic year archive rejects active sections',async()=>{const state=stub([[{id:1}],[{id:2}]]);await assert.rejects(year.archive(1),{status:409});assert.equal(state.rolledBack,true)});

test('batch listing and pagination count honor the same academic and parent filters', async t => {
  const queries = [];
  t.mock.method(db, 'execute', async (sql, params) => {
    queries.push({ sql, params });
    return [queries.length === 1 ? [] : [{ total: 12 }]];
  });
  const filters = { section_id: 2, course_id: 3, academic_year_id: 4, semester_id: 5, status: 'active', search: 'Lab' };
  await batches.list({ ...filters, page: 2, limit: 10 });
  assert.equal(await batches.count(filters), 12);
  assert.deepEqual(queries[0].params, [...queries[1].params, 10, 10]);
  assert.deepEqual(queries[1].params, ['%Lab%', '%Lab%', '%Lab%', 2, 'active', 3, 4, 5]);
  assert.match(queries[0].sql, /st.batch_id = b.id AND st.section_id = s.id/);
  assert.match(queries[0].sql, /st.status = 'active' AND st.enrollment_status = 'enrolled'/);
});

test('summaries count linked records across the selected academic scope', async t => {
  const queries = [];
  t.mock.method(db, 'execute', async (sql, params) => {
    queries.push({ sql, params });
    return [[{ total: 3, active: 2, inactive: 1, linked: queries.length === 1 ? '5' : 2 }]];
  });
  assert.equal((await sections.summary({ course_id: 3, academic_year_id: 4 })).linked, 5);
  assert.equal((await batches.summary({ course_id: 3, academic_year_id: 4 })).linked, 2);
  assert.match(queries[0].sql, /b.section_id = s.id/);
  assert.match(queries[1].sql, /COUNT\(DISTINCT b.section_id\)/);
  for (const { sql, params } of queries) {
    assert.doesNotMatch(sql, /LIMIT|OFFSET/);
    assert.deepEqual(params, [3, 4]);
  }
});

test('batch creation commits the selected parent after validating eligibility', async () => {
  const state = stub([[{ id: 9 }], [], { insertId: 7 }]);
  assert.deepEqual(await batches.create({ name: 'Cohort group', section_id: 9 }), { insertId: 7 });
  assert.deepEqual(state.queries[2].params, ['Cohort group', 9, 'active']);
  assert.equal(state.committed, true);
});

test('batch creation validates and persists the batch details', async () => {
  const state = stub([[{ id: 9 }], [{ id: 11 }], [], { insertId: 7 }]);
  await batches.create({
    name: 'Cohort group', section_id: 9, batch_code: 'GROUP-1',
    division_type: 'practical_lab', coordinator_faculty_id: 11, max_capacity: 30,
  });
  assert.deepEqual(state.queries[1].params, [11]);
  assert.deepEqual(state.queries[3].params, ['Cohort group', 9, 'active', 'GROUP-1', 'practical_lab', 11, 30]);
  assert.equal(state.committed, true);
});
