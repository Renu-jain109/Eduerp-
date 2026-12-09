// Faculty employment_status filter integration test
// Uses only SELECT queries — no writes to the DB.
'use strict';

const path = require('path');
// Load the backend .env before anything else so db.js picks up the credentials.
require('dotenv').config({ path: path.join(__dirname, '../../.env'), override: true });

const { list } = require('./faculty.model');
const db = require('../config/db');

async function run() {
  let passed = 0;
  let failed = 0;

  // Test 1: employment_status = 'active'
  try {
    const rows = await list({ employment_status: 'active', limit: 100 });
    const allActive = rows.every(r => r.employment_status === 'active');
    if (allActive) {
      console.log(`PASS: list({ employment_status: 'active' }) — ${rows.length} row(s), all have employment_status='active'`);
      passed++;
    } else {
      const bad = rows.filter(r => r.employment_status !== 'active');
      console.error(`FAIL: list({ employment_status: 'active' }) — ${bad.length} row(s) have wrong employment_status`);
      bad.forEach(r => console.error(`  id=${r.id} employment_status=${r.employment_status}`));
      failed++;
    }
  } catch (err) {
    console.error(`FAIL: list({ employment_status: 'active' }) threw: ${err.message}`);
    failed++;
  }

  // Test 2: employment_status = 'on_leave'
  try {
    const rows = await list({ employment_status: 'on_leave', limit: 100 });
    const allOnLeave = rows.every(r => r.employment_status === 'on_leave');
    if (allOnLeave) {
      console.log(`PASS: list({ employment_status: 'on_leave' }) — ${rows.length} row(s), all have employment_status='on_leave'`);
      passed++;
    } else {
      const bad = rows.filter(r => r.employment_status !== 'on_leave');
      console.error(`FAIL: list({ employment_status: 'on_leave' }) — ${bad.length} row(s) have wrong employment_status`);
      bad.forEach(r => console.error(`  id=${r.id} employment_status=${r.employment_status}`));
      failed++;
    }
  } catch (err) {
    console.error(`FAIL: list({ employment_status: 'on_leave' }) threw: ${err.message}`);
    failed++;
  }

  console.log(`\nResults: ${passed} passed, ${failed} failed`);
  return failed === 0;
}

run()
  .then(ok => { db.end(); process.exit(ok ? 0 : 1); })
  .catch(err => { console.error('Unexpected error:', err); db.end(); process.exit(1); });
