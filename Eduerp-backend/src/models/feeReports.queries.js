'use strict';

// Read-only building blocks for the future Fee Reports module. Monetary values
// remain MySQL DECIMAL strings so callers can choose a precision-safe format.
const db = require('../config/db');
async function byAcademicYear(yearId, conn = db) {
  if (!Number.isSafeInteger(Number(yearId)) || Number(yearId) < 1) throw Object.assign(new Error('Valid academic year required.'), { status: 400 });
  const [[dues]] = await conn.execute("SELECT COALESCE(SUM(amount),0) AS assessed, COALESCE(SUM(amount_paid),0) AS collected, COALESCE(SUM(amount-amount_paid),0) AS outstanding FROM fee_dues WHERE academic_year_id=? AND status='open'", [yearId]);
  const [[payments]] = await conn.execute("SELECT COUNT(*) AS attempts, COALESCE(SUM(p.status='failed'),0) AS failed, COALESCE(SUM(p.status='refunded'),0) AS refunded, COALESCE(SUM(p.status='reversed'),0) AS reversed FROM fee_payments p JOIN fee_dues d ON d.id=p.due_id WHERE d.academic_year_id=?", [yearId]);
  return { ...dues, ...payments };
}
module.exports = { byAcademicYear };
