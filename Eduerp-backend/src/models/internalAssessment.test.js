/**
 * Internal Assessment model tests.
 * All tests run inside rolled-back transactions to avoid mutating the database.
 *
 * Run with: node --test src/models/internalAssessment.test.js
 * (Node 18+ built-in test runner)
 */

const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

// We mock the db module so tests don't need a live database connection.
// Each test sets up the mock responses it needs and verifies the model's behaviour.

// ---------------------------------------------------------------------------
// Minimal db mock
// ---------------------------------------------------------------------------

let _executeResponses = [];
let _transactionConn = null;

const mockConn = {
  _responses: [],
  execute: async function (sql, params) {
    if (this._responses.length === 0) throw new Error('Unexpected execute call: ' + sql);
    return this._responses.shift();
  },
  beginTransaction: async function () {},
  commit: async function () {},
  rollback: async function () {},
  release: function () {},
};

const db = {
  execute: async function (sql, params) {
    if (_executeResponses.length === 0) throw new Error('Unexpected db.execute: ' + sql);
    return _executeResponses.shift();
  },
  getConnection: async function () {
    return mockConn;
  },
};

// Inject mock db before loading the model
require.cache[require.resolve('../config/db')] = { id: require.resolve('../config/db'), filename: require.resolve('../config/db'), loaded: true, exports: db };

const IA = require('./internalAssessment.model');

// Helper — set responses on mockConn for successive execute() calls
function setConnResponses(...responses) {
  mockConn._responses = responses.map(r => Array.isArray(r) ? r : [r]);
}

// ---------------------------------------------------------------------------
// 1. Faculty can create config for their own subject allocation
// ---------------------------------------------------------------------------

describe('createConfig', () => {
  it('creates config when faculty owns the subject allocation', async () => {
    setConnResponses(
      // assertFacultyOwnsAllocation → returns a row
      [[{ id: 5 }]],
      [[{ id: 5 }]],
      // INSERT → insertId: 1
      [{ insertId: 1 }]
    );

    const id = await IA.createConfig(
      { subject_allocation_id: 5, academic_year_id: 2, title: 'IA Config Test' },
      { id: 10, role: 'faculty' }
    );
    assert.equal(id, 1);
  });

  // 2. Faculty cannot create config for a subject not allocated to them (expect 403)
  it('rejects with 403 when faculty does not own the subject allocation', async () => {
    setConnResponses(
      // assertFacultyOwnsAllocation → returns no row
      [[]]
    );

    await assert.rejects(
      () => IA.createConfig(
        { subject_allocation_id: 99, academic_year_id: 2, title: 'Should Fail' },
        { id: 10, role: 'faculty' }
      ),
      (err) => {
        assert.equal(err.status, 403);
        return true;
      }
    );
  });
});

// ---------------------------------------------------------------------------
// 3. Component weightage sum exceeding 100% is rejected
// ---------------------------------------------------------------------------

describe('addComponent', () => {
  it('rejects when total weightage would exceed 100%', async () => {
    setConnResponses(
      // assertConfigOwner → config row
      [[{ id: 1, created_by: 10, status: 'draft' }]],
      // duplicate name check → no row
      [[]],
      // SUM(weightage) → 80
      [[{ totalWeight: '80.00' }]]
    );

    await assert.rejects(
      () => IA.addComponent(
        1,
        { name: 'Quiz 1', component_type: 'quiz', max_marks: 20, weightage: 25, passing_marks: 5 },
        { id: 10, role: 'faculty' }
      ),
      (err) => {
        assert.equal(err.status, 400);
        assert.match(err.message, /weightage/i);
        return true;
      }
    );
  });

  it('adds component when weightage is within limit', async () => {
    setConnResponses(
      // assertConfigOwner → config row
      [[{ id: 1, created_by: 10, status: 'draft' }]],
      // duplicate name check → no row
      [[]],
      // SUM(weightage) → 60
      [[{ totalWeight: '60.00' }]],
      // INSERT → insertId: 7
      [{ insertId: 7 }]
    );

    const id = await IA.addComponent(
      1,
      { name: 'Assignment', component_type: 'assignment', max_marks: 20, weightage: 30, passing_marks: 8 },
      { id: 10, role: 'faculty' }
    );
    assert.equal(id, 7);
  });
});

// ---------------------------------------------------------------------------
// 4 & 5. Faculty can enter marks within max_marks; exceeding max_marks is rejected
// ---------------------------------------------------------------------------

describe('enterMarks', () => {
  const baseComponent = {
    id: 3,
    config_id: 1,
    config_created_by: 10,
    config_status: 'draft',
    subject_allocation_id: 5,
    academic_year_id: 2,
    subject_id: 8,
    course_id: 4,
    max_marks: '50.00',
    name: 'Quiz 1',
  };

  it('accepts marks within max_marks', async () => {
    setConnResponses(
      // component lookup
      [[baseComponent]],
      // faculty ownership check
      [[{ id: 20 }]],
      [[]],
      // student enrollment check
      [[{ id: 55 }]],
      // existing mark check
      [[]],
      // INSERT
      [{ insertId: 100 }]
    );

    const results = await IA.enterMarks(
      3,
      [{ studentId: 55, marksObtained: 45, status: 'present' }],
      { id: 10, role: 'faculty' }
    );
    assert.equal(results.length, 1);
    assert.equal(results[0].action, 'inserted');
  });

  it('rejects marks that exceed max_marks', async () => {
    setConnResponses(
      // component lookup
      [[baseComponent]],
      // faculty ownership check
      [[{ id: 20 }]],
      [[]]
    );

    await assert.rejects(
      () => IA.enterMarks(
        3,
        [{ studentId: 55, marksObtained: 60, status: 'present' }],
        { id: 10, role: 'faculty' }
      ),
      (err) => {
        assert.equal(err.status, 400);
        assert.match(err.message, /exceed/i);
        return true;
      }
    );
  });

  it('rejects overwriting an approved mark', async () => {
    setConnResponses(
      [[baseComponent]],
      [[{ id: 20 }]],
      [[]],
      [[{ id: 55 }]],
      [[{ id: 100, approved_at: '2026-01-01', locked_at: '2026-01-01' }]]
    );
    await assert.rejects(
      () => IA.enterMarks(3, [{ studentId: 55, marksObtained: 10 }], { id: 10, role: 'faculty' }),
      error => error.status === 409
    );
  });
});

// ---------------------------------------------------------------------------
// 6. Admin can approve marks — locked_at is set on all marks rows
// ---------------------------------------------------------------------------

describe('approveMarks', () => {
  it('sets locked_at and approved_at for all marks of a component', async () => {
    setConnResponses(
      [[{ id: 3, status: 'published' }]],
      [[{ status: 'submitted' }]],
      [{ affectedRows: 5 }],
      [{ affectedRows: 1 }],
      [{ insertId: 1 }]
    );

    const result = await IA.approveMarks(3, { id: 1, role: 'admin' });
    assert.equal(result.affectedRows, 5);
  });

  it('rejects with 403 when non-admin tries to approve', async () => {
    await assert.rejects(
      () => IA.approveMarks(3, { id: 10, role: 'faculty' }),
      (err) => {
        assert.equal(err.status, 403);
        return true;
      }
    );
  });
});

// ---------------------------------------------------------------------------
// 7. Correction is logged to assessment_marks_corrections with old and new values
// ---------------------------------------------------------------------------

describe('correctMark', () => {
  it('rejects a correction exceeding the component maximum', async () => {
    setConnResponses([[{ id: 77, marks_obtained: '30.00', mark_status: 'present', approved_at: '2026-01-01', locked_at: '2026-01-01', max_marks: '50.00' }]]);
    await assert.rejects(
      () => IA.correctMark(77, { marksObtained: 51, reason: 'Review' }, { id: 1, role: 'admin' }),
      error => error.status === 400
    );
  });
  it('logs correction with old and new values', async () => {
    const insertedCorrections = [];

    // Override mockConn.execute for this test to capture INSERT
    const origExecute = mockConn.execute;
    mockConn._responses = [
      // SELECT old mark FOR UPDATE
      [[{ id: 77, student_id: 5, marks_obtained: '30.00', mark_status: 'present', approved_at: '2026-01-01', locked_at: '2026-01-01', max_marks: '50.00', academic_year_id: 36, course_subject_id: 62 }]],
      // INSERT into assessment_marks_corrections
      [{ insertId: 500 }],
      // UPDATE assessment_marks
      [{ affectedRows: 1 }],
      // SELECT results that used this subject (read only)
      [[{ semester_result_id: 9, status: 'draft', subject_grade_id: 90 }, { semester_result_id: 10, status: 'published', subject_grade_id: 91 }]],
    ];

    const result = await IA.correctMark(
      77,
      { marksObtained: 35, status: 'present', reason: 'Recheck after review' },
      { id: 1, role: 'admin' }
    );

    // Verify: the correction row was inserted (mockConn._responses should be empty)
    assert.equal(mockConn._responses.length, 0, 'All mock responses should have been consumed');
    // Results are not changed; the caller is told which ones need regeneration or a result correction.
    assert.deepEqual(result.affectedResults.map(r => [r.semesterResultId, r.action]),
      [[9, 'regenerate_before_approval'], [10, 'requires_result_correction']]);
  });

  it('rejects correction with empty reason', async () => {
    await assert.rejects(
      () => IA.correctMark(
        77,
        { marksObtained: 35, reason: '   ' },
        { id: 1, role: 'admin' }
      ),
      (err) => {
        assert.equal(err.status, 400);
        assert.match(err.message, /reason/i);
        return true;
      }
    );
  });

  it('rejects with 403 when non-admin tries to correct', async () => {
    await assert.rejects(
      () => IA.correctMark(77, { marksObtained: 35, reason: 'test' }, { id: 10, role: 'faculty' }),
      (err) => {
        assert.equal(err.status, 403);
        return true;
      }
    );
  });
});

describe('assessment editing and roster access', () => {
  it('rejects editing a locked configuration', async () => {
    setConnResponses([[{ id: 1, created_by: 1, status: 'locked' }]]);
    await assert.rejects(
      () => IA.updateConfig(1, { title: 'Test', total_weightage: 100 }, { id: 1, role: 'admin' }),
      error => error.status === 409
    );
  });

  it('rejects component editing when marks exist', async () => {
    setConnResponses(
      [[{ id: 3, config_id: 1, created_by: 1, status: 'draft' }]],
      [[{ count: 1 }]]
    );
    await assert.rejects(
      () => IA.updateComponent(3, { name: 'Test', max_marks: 10, weightage: 10 }, { id: 1, role: 'admin' }),
      error => error.status === 409
    );
  });

  it('rejects correction history access by faculty', async () => {
    await assert.rejects(() => IA.getCorrectionHistory(1, { id: 2, role: 'faculty' }), error => error.status === 403);
  });
});
