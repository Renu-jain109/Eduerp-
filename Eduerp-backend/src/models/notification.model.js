const db = require('../config/db');
const notices = require('./notice.model');

// Use the originating transaction and a stable event key to prevent duplicate delivery.
async function emit(executor, event, identities) {
  if (!identities.length) return;
  const [insert] = await executor.execute(`INSERT INTO notification_events
    (event_key,category,title,message,navigation_path) VALUES (?,?,?,?,?)
    ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)`,
    [event.key,event.category,event.title,event.message,event.path || null]);
  for (const identity of new Set(identities)) await executor.execute(
    'INSERT IGNORE INTO notification_recipients (notification_id,identity_id) VALUES (?,?)', [insert.insertId,identity]);
}
async function emitIfAvailable(executor,event,identities) {
  const [[schema]]=await executor.execute(`SELECT COUNT(*) AS total FROM information_schema.tables
    WHERE table_schema=DATABASE() AND table_name IN ('notification_events','notification_recipients')`);
  if(Number(schema.total)===0) return;
  if(Number(schema.total)!==2) throw Object.assign(new Error('Notification schema is incomplete.'),{status:503});
  return emit(executor,event,identities);
}
async function list(auth, {page=1,limit=20,category='',unread=false,search=''} = {}) {
  if (!await notices.targetingAvailable()) throw Object.assign(new Error('Notifications require migrations 071, 103 and 104.'),{status:503});
  const noticeQuery=notices.visibilityQuery(auth,true);
  const combined=`SELECT CONCAT('event:',e.id) AS id,e.category,e.title,e.message,e.navigation_path,e.created_at,r.read_at
    FROM notification_events e JOIN notification_recipients r ON r.notification_id=e.id
    JOIN users u ON u.identity_id=r.identity_id WHERE u.id=?
    UNION ALL SELECT CONCAT('notice:',n.id),'notice',n.title,n.description,NULL,n.publish_date,n.read_at
    FROM (${noticeQuery.sql}) n`;
  const params=[auth.id,...noticeQuery.params];
  const where=[]; const filters=[];
  if(category==='event') where.push("id LIKE 'event:%'");
  else if(category){where.push('category=?');filters.push(category);}
  if(unread)where.push('read_at IS NULL');
  if(search){where.push('(title LIKE ? OR message LIKE ? OR category LIKE ?)');filters.push(...Array(3).fill(`%${search}%`));}
  const clause=where.length?'WHERE '+where.join(' AND '):'';
  const [[counts]]=await db.execute(`SELECT COUNT(*) AS total, COALESCE(SUM(read_at IS NULL),0) AS unread_count FROM (${combined}) feed`,params);
  const [[matching]]=await db.execute(`SELECT COUNT(*) AS total FROM (${combined}) feed ${clause}`,[...params,...filters]);
  const [data]=await db.execute(`SELECT * FROM (${combined}) feed ${clause} ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`,[...params,...filters,limit,(page-1)*limit]);
  return {data,total:Number(matching.total),total_count:Number(counts.total),unread_count:Number(counts.unread_count),page,limit};
}
async function read(auth, kind, id) {
  if (kind==='notice') return notices.markRead(auth,id);
  const [result]=await db.execute(`UPDATE notification_recipients r JOIN users u ON u.identity_id=r.identity_id
    SET r.read_at=COALESCE(r.read_at,UTC_TIMESTAMP()) WHERE r.notification_id=? AND u.id=?`,[id,auth.id]);
  if (!result.affectedRows) throw Object.assign(new Error('Notification not found.'),{status:404});
}
async function readAll(auth) {
  if (!await notices.targetingAvailable()) throw Object.assign(new Error('Notice read tracking requires migration 103.'),{status:503});
  const visible=notices.visibilityQuery(auth,true);
  await db.execute(`INSERT IGNORE INTO notice_reads (notice_id,identity_id)
    SELECT n.id,u.identity_id FROM (${visible.sql}) n JOIN users u ON u.id=?`,[...visible.params,auth.id]);
  await db.execute(`UPDATE notification_recipients r JOIN users u ON u.identity_id=r.identity_id
    SET r.read_at=UTC_TIMESTAMP() WHERE u.id=? AND r.read_at IS NULL`,[auth.id]);
}
module.exports={emit,emitIfAvailable,list,read,readAll};
