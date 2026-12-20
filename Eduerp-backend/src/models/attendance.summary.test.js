const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const attendance = require('./attendance.model');

for (const hasHistory of [true, false]) {
  test(`faculty summary preserves historical records with history table ${hasHistory ? 'present' : 'absent'}`, async t => {
    let summarySql;
    t.mock.method(db, 'execute', async (sql, params) => {
      if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) return [[]];
      if (sql.includes('information_schema.tables')) return [hasHistory ? [{ available: 1 }] : []];
      assert.deepEqual(params, [12]);
      summarySql = sql;
      return [[{ sessions: 1, records: 1, present: 1 }]];
    });
    assert.equal((await attendance.summary({ id: 12, role: 'faculty' }, {})).percentage, 100);
    assert.doesNotMatch(summarySql, /st\.(status|enrollment_status)/);
    assert.match(summarySql, /st\.section_id=a\.section_id/);
    if (hasHistory) {
      assert.match(summarySql, /ep\.opened_at < sess\.session_date \+ INTERVAL 1 DAY/);
      assert.match(summarySql, /ep\.closed_at > sess\.session_date/);
      assert.match(summarySql, /ep\.section_id=a\.section_id/);
      assert.match(summarySql, /OR \(NOT EXISTS \(SELECT 1 FROM student_enrollment_periods/);
    } else {
      assert.doesNotMatch(summarySql, /student_enrollment_periods/);
    }
  });
}
