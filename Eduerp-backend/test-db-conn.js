require('dotenv').config();
const db = require('./src/config/db');
(async () => {
  try {
    const [rows] = await db.query('SELECT 1 as ok');
    console.log('Connection ok', rows);
  } catch (e) {
    console.error('DB error', e);
  }
})();
