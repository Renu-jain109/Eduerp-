const db = require('./src/config/db');
async function cleanup() {
  // Clean all test students (by email pattern)
  const [s] = await db.execute(
    "SELECT s.id, s.identity_id FROM students s JOIN institutional_identities ii ON ii.id=s.identity_id WHERE ii.email LIKE 'apistudent%'"
  );
  for (const row of s) {
    await db.execute('DELETE FROM students WHERE id=?', [row.id]);
    await db.execute('DELETE FROM institutional_identities WHERE id=?', [row.identity_id]);
  }
  // Clean all test parents (by email pattern)
  const [p] = await db.execute(
    "SELECT p.id, p.identity_id FROM parents p JOIN institutional_identities ii ON ii.id=p.identity_id WHERE ii.email LIKE 'apiparent%'"
  );
  for (const row of p) {
    await db.execute('DELETE FROM parent_student_relationships WHERE parent_identity_id=?', [row.identity_id]);
    await db.execute('DELETE FROM parents WHERE id=?', [row.id]);
    await db.execute('DELETE FROM institutional_identities WHERE id=?', [row.identity_id]);
  }
  // Also clean any orphaned institutional_identities with apiparent or apistudent email
  const [orphans] = await db.execute(
    "SELECT id FROM institutional_identities WHERE email LIKE 'apiparent%' OR email LIKE 'apistudent%'"
  );
  for (const row of orphans) {
    await db.execute('DELETE FROM activation_codes WHERE identity_id=?', [row.id]);
    await db.execute('DELETE FROM institutional_identities WHERE id=?', [row.id]);
  }
  console.log('Cleaned: students=' + s.length + ' parents=' + p.length + ' orphans=' + orphans.length);
  db.end();
}
cleanup().catch(e => { console.error('CLEANUP ERROR:', e.message); process.exit(1); });
