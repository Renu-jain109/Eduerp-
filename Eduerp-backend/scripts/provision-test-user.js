// Local-only test provisioning; never use with real institutional accounts.
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const db = require('../src/config/db');
async function hiddenPassword() {
  if (!process.stdin.isTTY) throw new Error('Interactive terminal required');
  process.stdout.write('Enter a test password (at least 12 characters; input hidden): ');
  process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let value = '';
    const handle = chunk => {
      for (const c of chunk) {
        if (c === '\u0003') { finish(); reject(new Error('Cancelled')); return; }
        if (c === '\r' || c === '\n') { finish(); resolve(value); return; }
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1);
        else if (c >= ' ') value += c;
      }
    };
    function finish() { process.stdin.off('data', handle); process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write('\n'); }
    process.stdin.on('data', handle);
  });
}
async function run() {
  const role = process.argv[2], studentId = process.argv[3];
  if (!['student','faculty','parent','admin'].includes(role)) throw new Error('Use: node scripts/provision-test-user.js <student|faculty|parent|admin> [student-identifier]');
  if (role === 'parent' && !studentId) throw new Error('Parent requires an existing test student identifier');
  const password = await hiddenPassword();
  if (password.length < 12 || Buffer.byteLength(password) > 72) throw new Error('Password must be at least 12 characters and at most 72 UTF-8 bytes');
  const suffix = crypto.randomBytes(8).toString('hex');
  const identifier = role === 'parent' ? `phase2-${suffix}@example.invalid` : `PHASE2-TEST-${role}-${suffix}`;
  const adminEmail = role === 'admin' ? `phase2-admin-${suffix}@example.invalid` : null;
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [roles] = await connection.execute('SELECT id FROM roles WHERE name = ?', [role]);
    if (roles.length !== 1) throw new Error('Role missing');
    const [created] = await connection.execute('INSERT INTO institutional_identities (role_id,institutional_id,email,full_name) VALUES (?,?,?,?)', [roles[0].id, role === 'parent' ? null : identifier, role === 'parent' ? identifier : adminEmail, 'Manual test ' + role]);
    if (role === 'parent') {
      const [students] = await connection.execute("SELECT i.id FROM institutional_identities i JOIN roles r ON r.id=i.role_id WHERE r.name='student' AND i.status='active' AND i.institutional_id=? AND i.institutional_id LIKE 'PHASE2-TEST-%'", [studentId]);
      if (students.length !== 1) throw new Error('Active test student not found');
      await connection.execute('INSERT INTO parent_student_relationships (parent_identity_id,student_identity_id,verified_at) VALUES (?,?,UTC_TIMESTAMP())', [created.insertId, students[0].id]);
    }
    await connection.execute('INSERT INTO users (identity_id,password_hash,activated_at) VALUES (?,?,UTC_TIMESTAMP())', [created.insertId, await bcrypt.hash(password, 12)]);
    await connection.commit();
    console.log('Test account identifier:', identifier);
    if (adminEmail) console.log('Test admin email:', adminEmail);
  } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
}
run().catch(() => { console.error('Provisioning failed. Check arguments, permissions and database availability.'); process.exitCode = 1; }).finally(() => db.end());
