const db=require('./src/config/db');
const bcrypt=require('bcryptjs');
const crypto=require('crypto');
async function main(){
  const hash=await bcrypt.hash('TestAdmin@9999',12);
  const suffix=crypto.randomBytes(4).toString('hex');
  const email='test-tasks-'+suffix+'@example.invalid';
  const conn=await db.getConnection();
  try{
    await conn.beginTransaction();
    const[r]=await conn.execute('SELECT id FROM roles WHERE name=?',['admin']);
    const[i]=await conn.execute('INSERT INTO institutional_identities(role_id,email,full_name,status) VALUES(?,?,?,?)',[r[0].id,email,'Task Test Admin','active']);
    await conn.execute('INSERT INTO users(identity_id,password_hash,activated_at) VALUES(?,?,UTC_TIMESTAMP())',[i.insertId,hash]);
    await conn.commit();
    console.log('EMAIL:'+email);
  }catch(e){await conn.rollback();console.error(e.message);}finally{conn.release();db.end();}
}
main();
