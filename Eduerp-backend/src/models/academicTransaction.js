const db = require('../config/db');
const fail = (status, message) => Object.assign(new Error(message), { status });

async function transaction(work) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const value = await work(connection);
    await connection.commit();
    return value;
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_LOCK_WAIT_TIMEOUT') {
      throw fail(409, 'The academic records are locked by another database transaction. Complete that transaction and retry.');
    }
    if (['ER_LOCK_DEADLOCK', 'ER_DUP_ENTRY'].includes(error.code)) {
      throw fail(409, 'The academic records changed during this request. Refresh and retry.');
    }
    throw error;
  } finally {
    connection.release();
  }
}

async function ready(executor, table) {
  const [[row]] = await executor.execute(
    'SELECT 1 AS available FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [table]
  );
  return Boolean(row);
}

function supported(error, res, next) {
  if (error.code === 'ER_NO_SUCH_TABLE') {
    return res.status(503).json({ success: false, message: 'This module is awaiting its approved database migration.' });
  }
  if (error.status) return res.status(error.status).json({ success: false, message: error.message });
  return next(error);
}

module.exports = { fail, transaction, ready, supported };
