const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const Department = require('./department.model');
const Course = require('./course.model');
const Semester = require('./semester.model');
const DepartmentController = require('../controllers/department.controller');
const CourseController = require('../controllers/course.controller');
const SemesterController = require('../controllers/semester.controller');
const originalGetConnection = db.getConnection.bind(db);
after(async () => { db.getConnection = originalGetConnection; await db.end(); });

function stubConnection(results) {
  const state = { committed: false, rolledBack: false, queries: [] };
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { state.committed = true; },
    rollback: async () => { state.rolledBack = true; },
    release: () => {},
    execute: async (sql, params) => { state.queries.push({ sql, params }); return [results.shift()]; }
  };
  db.getConnection = async () => connection;
  return state;
}

test('department archive rejects active course dependencies and rolls back', async () => {
  const state = stubConnection([[{ id: 1 }], [{ id: 2 }]]);
  assert.equal(await Department.archive(1), 'dependent');
  assert.equal(state.rolledBack, true); assert.equal(state.committed, false);
  assert.deepEqual(state.queries[1].params, [1]);
});
test('course creation rejects inactive parent', async () => {
  const state = stubConnection([[{ status: 'inactive' }]]);
  await assert.rejects(Course.create({ code: 'C', name: 'Test', department_id: 1, status: 'active' }), { code: 'INVALID_PARENT' });
  assert.equal(state.rolledBack, true); assert.equal(state.committed, false);
});
test('semester number cannot exceed course total', async () => {
  const state = stubConnection([[{ status: 'active', total_semesters: 4 }]]);
  await assert.rejects(Semester.save(null, { course_id: 1, name: 'Test', semester_number: 5, start_date: '2026-01-01', end_date: '2026-06-01' }), { code: 'INVALID' });
  assert.equal(state.rolledBack, true); assert.equal(state.committed, false);
});
test('semester date range must be increasing', async () => {
  const state = stubConnection([]);
  await assert.rejects(Semester.save(null, { course_id: 1, name: 'Test', semester_number: 1, start_date: '2026-06-01', end_date: '2026-01-01' }), { code: 'INVALID' });
  assert.equal(state.rolledBack, true); assert.equal(state.committed, false);
});
test('semester summary counts linked courses once and keeps courses with zero semesters', async t => {
  const courses = [
    { id: 1, name: 'Course A', code: 'A', total: 3, active: 2, inactive: 1 },
    { id: 2, name: 'Course B', code: 'B', total: 0, active: 0, inactive: 0 },
    { id: 3, name: 'Course C', code: 'C', total: 1, active: 0, inactive: 1 }
  ];
  t.mock.method(db, 'execute', async () => [courses]);
  assert.deepEqual(await Semester.summary(), {
    totals: { all: 4, active: 2, inactive: 2, linked: 2 },
    courses
  });
});
test('semester search and filtered count use the same bound criteria', async t => {
  const execute = t.mock.method(db, 'execute', async sql => sql.startsWith('SELECT COUNT(*)')
    ? [[{ total: 1 }]] : [[{ id: 4, curriculum_credits: '7.5', mapped_subject_count: 2 }]]);
  const options = { search: 'Course', courseId: 2, status: 'active', page: 3, limit: 10, sortBy: 'start_date', sortOrder: 'desc' };
  const rows = await Semester.list(options);
  assert.deepEqual(rows, [{ id: 4, curriculum_credits: '7.5', mapped_subject_count: 2 }]);
  assert.equal(await Semester.count(options), 1);
  const [listCall, countCall] = execute.mock.calls.map(call => call.arguments);
  assert.deepEqual(listCall[1], [...countCall[1], 10, 20]);
  assert.deepEqual(countCall[1], [...Array(6).fill('%Course%'), 2, 'active']);
  assert.match(listCall[0], /ORDER BY s\.start_date DESC, s\.id ASC/);
});
test('all three list controllers default to five and retain explicit limits', async () => {
  const originalExecute = db.execute;
  const originals = [Department.list, Department.count, Course.list, Semester.list, Semester.count];
  const seen = [];
  Department.list = Course.list = Semester.list = async options => { seen.push(options); return []; };
  Department.count = Semester.count = async () => 12;
  db.execute = async () => [[{ total: 12 }]];
  try {
    for (const controller of [DepartmentController, CourseController, SemesterController]) {
      for (const limit of [undefined, '1', '100']) {
        let body;
        const response = { json: value => { body = value; }, status: () => response };
        await controller.list({ query: { page: '2', ...(limit ? { limit } : {}) } }, response);
        const expected = limit ? Number(limit) : 5;
        assert.equal(seen.at(-1).limit, expected);
        assert.equal(body.pagination.page, 2);
        assert.equal(body.pagination.total, 12);
        assert.equal(body.pagination.totalPages, Math.ceil(12 / expected));
      }
    }
  } finally {
    [Department.list, Department.count, Course.list, Semester.list, Semester.count] = originals;
    db.execute = originalExecute;
  }
});
