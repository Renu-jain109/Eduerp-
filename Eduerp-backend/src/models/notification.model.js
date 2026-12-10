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
const DEFAULT_PREFERENCES = {
  email_notifications: true,
  in_app_notifications: true,
  notice_alerts: true,
  academic_alerts: true,
};

async function preferencesTableAvailable() {
  const [[schema]] = await db.execute(
    `SELECT COUNT(*) AS total FROM information_schema.tables
     WHERE table_schema = DATABASE() AND table_name = 'notification_preferences'`
  );
  return Number(schema.total) === 1;
}

async function getPreferences(auth) {
  if (!(await preferencesTableAvailable())) {
    return { ...DEFAULT_PREFERENCES, persisted: false };
  }
  const [rows] = await db.execute(
    `SELECT p.email_notifications, p.in_app_notifications, p.notice_alerts, p.academic_alerts
     FROM users u
     LEFT JOIN notification_preferences p ON p.identity_id = u.identity_id
     WHERE u.id = ?`,
    [auth.id]
  );
  if (!rows.length || rows[0].email_notifications === null) {
    return { ...DEFAULT_PREFERENCES, persisted: true };
  }
  const r = rows[0];
  return {
    email_notifications: Boolean(r.email_notifications),
    in_app_notifications: Boolean(r.in_app_notifications),
    notice_alerts: Boolean(r.notice_alerts),
    academic_alerts: Boolean(r.academic_alerts),
    persisted: true,
  };
}

async function updatePreferences(auth, prefs) {
  if (!(await preferencesTableAvailable())) {
    throw Object.assign(new Error('Notification preferences require migration 105.'), { status: 503 });
  }
  const [users] = await db.execute('SELECT identity_id FROM users WHERE id = ?', [auth.id]);
  if (!users.length || !users[0].identity_id) {
    throw Object.assign(new Error('User identity not found.'), { status: 404 });
  }
  const identityId = users[0].identity_id;
  await db.execute(
    `INSERT INTO notification_preferences
      (identity_id, email_notifications, in_app_notifications, notice_alerts, academic_alerts)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
      email_notifications = VALUES(email_notifications),
      in_app_notifications = VALUES(in_app_notifications),
      notice_alerts = VALUES(notice_alerts),
      academic_alerts = VALUES(academic_alerts)`,
    [
      identityId,
      prefs.email_notifications ? 1 : 0,
      prefs.in_app_notifications ? 1 : 0,
      prefs.notice_alerts ? 1 : 0,
      prefs.academic_alerts ? 1 : 0,
    ]
  );
  return getPreferences(auth);
}

module.exports={emit,emitIfAvailable,list,read,readAll,getPreferences,updatePreferences};
