'use strict';
/**
 * Central permission checking, built on migration 124 (access_roles, access_permission_groups, access_role_permissions)
 * and, once applied, migration 139 (can_approve / can_publish / can_export flags and the finance, assignment, material,
 * mentoring, request, message and admission-report groups).
 *
 * How it works
 *  1. app.js mounts permissionGate.mount(app). Each API prefix is tagged with one permission group code (req.permissionGroup).
 *  2. authenticate() (admin and faculty) and authorize() (everyone) call check() after the fixed role rules pass. The matrix
 *     therefore only ever NARROWS what the role check already allows. It never adds access.
 *  3. The action comes from an explicit rule table (RULES) and otherwise from the HTTP method. classify() says which.
 *  4. The effective policy for a login role is read from the database on every request (5 second cache, cleared on every
 *     matrix change), so permission edits reach active sessions at once.
 *
 * Policy modes
 *  - legacy : tables not deployed, no access_roles row for the login role, the role has never been configured (no permission
 *             rows and no 'permissions_updated' event), or the route's group is not in the permission catalogue yet.
 *             Behaviour is exactly what it was before this module.
 *  - matrix : the role has been configured. A group needs an explicit grant for the action. A missing row means denied.
 *             Saving a matrix with every box unticked is still "configured", so it denies everything.
 *
 * Actions: view, create, edit, delete, approve, publish, export.
 *  Until migration 139 is applied the table has no approve/publish/export columns, so approve and publish follow `edit`
 *  and export follows `view`. After it, they are separate flags (migration 139 copies the current edit/view values into them,
 *  so no role gains anything).
 *
 * Lockout protection: the admin login role always keeps full access to PROTECTED_GROUPS, whatever the matrix says,
 * and rolesPermissions.setPermissions refuses to save a matrix that would remove it.
 * Self-service: student requests to /me style paths, the student study-material routes and the personal
 * messages group are scoped to the caller's own record inside the controllers and are not matrix controlled.
 * Notifications are personal and are not a permission group at all.
 */
const db = require('../config/db');

const ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'publish', 'export'];
const EXTENDED = ['approve', 'publish', 'export'];
const PROTECTED_GROUPS = ['dashboard', 'roles_permissions', 'user_accounts', 'system_settings'];
const SELF_SERVICE_GROUPS = ['messages'];
const TTL_MS = 5000;

/** API prefix -> permission group code. Codes come from migration 124 and migration 139. */
const GROUP_BY_PREFIX = {
  '/api/academic-years': 'academic_years', '/api/session-management': 'academic_years',
  '/api/academic-calendar': 'academic_calendar',
  '/api/departments': 'departments',
  '/api/courses': 'courses', '/api/curricula': 'courses',
  '/api/semesters': 'semesters',
  '/api/sections': 'sections_batches', '/api/batches': 'sections_batches',
  '/api/subjects': 'subjects', '/api/subject-allocations': 'subjects', '/api/syllabus': 'syllabus',
  '/api/students': 'students', '/api/academic-progression': 'students',
  '/api/faculty': 'faculty', '/api/faculty-responsibilities': 'faculty', '/api/faculty-reports': 'faculty',
  '/api/designations': 'designations',
  '/api/user-accounts': 'user_accounts',
  '/api/attendance': 'attendance', '/api/attendance-analytics': 'attendance',
  '/api/timetable': 'timetable',
  '/api/examinations': 'examinations', '/api/examination-reports': 'examinations',
  '/api/results': 'results',
  '/api/internal-assessments': 'internal_assessment', '/api/faculty-assessments': 'internal_assessment',
  '/api/student-performance': 'student_performance', '/api/faculty-student-performance': 'student_performance',
  '/api/notices': 'notices',
  '/api/documents': 'documents',
  '/api/roles-permissions': 'roles_permissions',
  '/api/system-settings': 'system_settings', '/api/backup-recovery': 'system_settings',
  '/api/activity-log': 'activity_log',
  // Added by migration 139. Until it is applied these groups are not in the catalogue and the routes keep role-only rules.
  '/api/fee-structures': 'fee_structure',
  '/api/fee-collection': 'fee_collection',
  '/api/payments': 'payment_history',
  '/api/fee-reports': 'fee_reports',
  '/api/assignments': 'assignments',
  '/api/study-materials': 'study_materials',
  '/api/mentor-allocations': 'mentoring', '/api/student-mentoring': 'mentoring',
  '/api/academic-requests': 'academic_requests', '/api/faculty-academic-requests': 'academic_requests',
  '/api/messages': 'messages',
  '/api/admission-reports': 'admission_reports',
  // Faculty Portal APIs, mapped to the group of the shared data they read or change, so a configured Faculty matrix
  // applies to them as well. While the Faculty role is unconfigured, check() keeps legacy role-only behaviour.
  // Not mapped on purpose (personal self-service, no matching group): faculty-classes (own roster), faculty-duties
  // (own duty list), faculty-documents (own files; admin review is admin-only).
  '/api/faculty-teaching': 'syllabus',
  '/api/faculty-calendar': 'academic_calendar',
  '/api/faculty-examinations': 'examinations',
  '/api/faculty-study-materials': 'study_materials',
  '/api/faculty-results': 'results',
  '/api/faculty-attendance': 'attendance',
  '/api/faculty-mentoring': 'mentoring',
  '/api/faculty-notices': 'notices',
  '/api/faculty-assignments': 'assignments',
  '/api/faculty-messages': 'messages',
};

/** Groups that migration 139 adds. */
const NEW_GROUPS = ['fee_structure', 'fee_collection', 'payment_history', 'fee_reports', 'assignments', 'study_materials', 'mentoring', 'academic_requests', 'messages', 'admission_reports'];

/**
 * Explicit action rules, first match wins. [method or '*', path regex, action].
 * Anything that matches none of these falls back to the HTTP method and is reported as not explicit.
 * The route audit test requires every sensitive-looking route to match a rule here.
 */
const RULES = [
  // Data leaving the system
  ['GET', /\/export(\/|$)/, 'export'],
  ['GET', /^\/api\/backup-recovery\/[^/]+\/download$/, 'export'],
  ['GET', /^\/api\/(documents|study-materials)\/[^/]+\/download$/, 'export'],
  ['GET', /^\/api\/study-materials\/student\/[^/]+\/download$/, 'view'], // student's own material (self-service, see isSelfService)
  // Faculty opening a file they may already read (own or class material, a message they are part of)
  ['GET', /^\/api\/faculty-(study-materials|teaching\/materials|messages\/attachments)\/[^/]+\/download$/, 'view'],
  // Refunds, approvals, locks, verification, corrections of recorded marks
  ['POST', /^\/api\/payments\/[^/]+\/refund$/, 'approve'],
  ['POST', /\/(approve|reject)$/, 'approve'],
  ['POST', /\/lock$/, 'approve'],
  ['POST', /^\/api\/documents\/[^/]+\/verify$/, 'approve'],
  ['POST', /^\/api\/backup-recovery\/[^/]+\/(verify|restore-check)$/, 'approve'],
  ['POST', /\/admit-cards\/[^/]+\/revoke$/, 'approve'],
  ['PATCH', /\/(marks|subject-grades)\/[^/]+\/correct$/, 'approve'],
  ['PATCH', /^\/api\/attendance\/correct\/[^/]+$/, 'approve'],
  // Making things visible to others
  ['POST', /\/(publish|unpublish)(\/bulk)?$/, 'publish'],
  ['POST', /^\/api\/examinations\/[^/]+\/admit-cards$/, 'publish'],
  ['POST', /^\/api\/messages\/[^/]+\/send$/, 'publish'],
  ['POST', /^\/api\/fee-structures\/[^/]+\/activate$/, 'publish'],
  // Soft delete, restore and state changes
  ['POST', /\/archive$/, 'delete'],
  ['POST', /\/(restore|activate|reactivate|reopen|close|cancel|end|resolve|review|suspend|generate-activation-code)$/, 'edit'],
  ['POST', /\/cgpa\/recalculate\//, 'edit'],
  ['POST', /\/revisions\/[^/]+\/cancel$/, 'edit'],
];

/** Words that make a route sensitive. Every mapped route containing one must be matched by an explicit rule. */
const SENSITIVE_WORDS = /(approve|reject|publish|export|download|refund|verify|lock|revoke|archive|restore|cancel|send|correct|suspend|reactivate|activate|recalculate|admit-cards)/;

let cache = new Map();
let snapshot = null;

function invalidate() { cache = new Map(); snapshot = null; }

/** Classify a request. `explicit` is false when the action came only from the HTTP method. */
function classify(method, path) {
  const m = String(method || 'GET').toUpperCase();
  const p = String(path || '').split('?')[0].toLowerCase().replace(/\/+$/, '');
  for (const [rm, re, action] of RULES) {
    if ((rm === '*' || rm === m) && re.test(p)) return { action, explicit: true };
  }
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return { action: 'view', explicit: false };
  if (m === 'DELETE') return { action: 'delete', explicit: false };
  if (m === 'PUT' || m === 'PATCH') return { action: 'edit', explicit: false };
  return { action: 'create', explicit: false };
}
const actionFor = (method, path) => classify(method, path).action;

function isSelfService(role, path, group) {
  if (role !== 'student') return false;
  if (SELF_SERVICE_GROUPS.includes(group)) return true;
  const p = String(path || '').split('?')[0].toLowerCase();
  return /(^|\/)me(\/|$)/.test(p) || /^\/api\/study-materials\/student(\/|$)/.test(p);
}

/** What the database offers: are the tables there, which groups exist, and are the extended flag columns there. */
async function catalogue() {
  if (snapshot && Date.now() - snapshot.at < TTL_MS) return snapshot;
  const [rows] = await db.execute(
    `SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE()
     AND table_name IN ('access_roles','access_permission_groups','access_role_permissions','access_role_events')`);
  const deployed = Number(rows && rows[0] && rows[0].n) === 4;
  let codes = new Set();
  let extended = false;
  if (deployed) {
    const [g] = await db.execute('SELECT code FROM access_permission_groups');
    codes = new Set((g || []).map((r) => r.code));
    const [c] = await db.execute(
      `SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'access_role_permissions'
       AND column_name IN ('can_approve','can_publish','can_export')`);
    extended = Number(c && c[0] && c[0].n) === 3;
  }
  snapshot = { deployed, codes, extended, at: Date.now() };
  return snapshot;
}

const flagsOf = (p, extended) => {
  const view = !!p.can_view; const edit = !!p.can_edit;
  return {
    view, create: !!p.can_create, edit, delete: !!p.can_delete,
    approve: extended ? !!p.can_approve : edit, publish: extended ? !!p.can_publish : edit, export: extended ? !!p.can_export : view,
  };
};
const fullGrant = () => Object.fromEntries(ACTIONS.map((a) => [a, true]));

/** Load the policy for one login role (admin, faculty, student). */
async function policyFor(role) {
  const hit = cache.get(role);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.policy;
  const cat = await catalogue();
  let policy = { mode: 'legacy', groups: {}, reason: 'tables-not-deployed', codes: cat.codes };
  if (cat.deployed) {
    const [roles] = await db.execute(
      'SELECT ar.id, ar.status FROM access_roles ar JOIN roles r ON r.id = ar.auth_role_id WHERE r.name = ? LIMIT 1', [role]);
    if (!roles.length) {
      policy = { mode: 'legacy', groups: {}, reason: 'no-access-role', codes: cat.codes };
    } else {
      const roleRow = roles[0];
      const extra = cat.extended ? ', p.can_approve, p.can_publish, p.can_export' : '';
      const [perms] = await db.execute(
        `SELECT g.code, p.can_view, p.can_create, p.can_edit, p.can_delete${extra} FROM access_role_permissions p
         JOIN access_permission_groups g ON g.id = p.group_id WHERE p.role_id = ?`, [roleRow.id]);
      let configured = perms.length > 0;
      if (!configured) {
        const [ev] = await db.execute("SELECT 1 AS x FROM access_role_events WHERE role_id = ? AND action = 'permissions_updated' LIMIT 1", [roleRow.id]);
        configured = ev.length > 0;
      }
      if (!configured && roleRow.status === 'active') {
        policy = { mode: 'legacy', groups: {}, reason: 'unconfigured', codes: cat.codes };
      } else {
        const groups = {};
        if (roleRow.status === 'active') for (const p of perms) groups[p.code] = flagsOf(p, cat.extended);
        policy = { mode: 'matrix', groups, reason: roleRow.status === 'active' ? 'configured' : 'role-inactive', codes: cat.codes };
      }
    }
  }
  if (policy.mode === 'matrix' && role === 'admin') for (const code of PROTECTED_GROUPS) policy.groups[code] = fullGrant();
  cache.set(role, { policy, at: Date.now() });
  return policy;
}

/**
 * Decide one request. Call after the fixed role check has passed.
 * @returns {Promise<{allowed:boolean, reason:string, group?:string, action?:string}>}
 */
async function check(req) {
  const group = req.permissionGroup;
  if (!group) return { allowed: true, reason: 'ungrouped' };
  const role = req.auth && req.auth.role;
  if (!role) return { allowed: false, reason: 'no-identity' };
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  if (isSelfService(role, path, group)) return { allowed: true, reason: 'self-service', group };
  const { action } = classify(req.method, path);
  const policy = await policyFor(role);
  if (policy.mode === 'legacy') return { allowed: true, reason: `legacy:${policy.reason}`, group, action };
  if (!policy.codes.has(group)) return { allowed: true, reason: 'legacy:group-not-in-catalogue', group, action };
  const grant = policy.groups[group];
  if (grant && grant[action]) return { allowed: true, reason: 'granted', group, action };
  return { allowed: false, reason: grant ? 'action-not-granted' : 'group-not-granted', group, action };
}

/** Effective permissions for the signed-in role, for the frontend. */
async function effective(role) {
  const policy = await policyFor(role);
  const protectedGroups = role === 'admin' ? PROTECTED_GROUPS : [];
  if (policy.mode === 'legacy') return { enforced: false, groups: {}, catalogue: [], protectedGroups };
  return { enforced: true, groups: policy.groups, catalogue: [...policy.codes], protectedGroups };
}

const FLAG_OF = { view: 'can_view', create: 'can_create', edit: 'can_edit', delete: 'can_delete', approve: 'can_approve', publish: 'can_publish', export: 'can_export' };

/** Can this actor hold (and therefore grant) every ticked action? Used to stop privilege escalation. */
async function assertCanGrant(actor, rows, groupCodeById) {
  if (!actor || !actor.role) return;
  const policy = await policyFor(actor.role);
  if (policy.mode === 'legacy') return;
  for (const row of rows) {
    const code = groupCodeById.get(row.group_id);
    const mine = policy.groups[code] || {};
    for (const action of ACTIONS) {
      if (row[FLAG_OF[action]] && !mine[action]) {
        throw Object.assign(new Error(`You cannot grant ${action} access to ${code} because you do not hold it yourself.`), { status: 403 });
      }
    }
  }
}

/** The admin login role must keep full access to the protected groups. */
function assertAdminFloor(rows, groupCodeById) {
  const have = new Map();
  for (const r of rows) have.set(groupCodeById.get(r.group_id), r);
  const missing = PROTECTED_GROUPS.filter((code) => {
    const r = have.get(code);
    // approve/publish/export may be absent (derived) before migration 139. The four base flags must be set.
    return !(r && r.can_view && r.can_create && r.can_edit && r.can_delete
      && EXTENDED.every((a) => r[FLAG_OF[a]] === undefined || r[FLAG_OF[a]]));
  });
  if (missing.length) {
    throw Object.assign(new Error(`The Administrator role must keep full access to: ${missing.join(', ')}. This prevents locking everyone out.`), { status: 409 });
  }
}

module.exports = {
  ACTIONS, EXTENDED, FLAG_OF, PROTECTED_GROUPS, NEW_GROUPS, SELF_SERVICE_GROUPS, GROUP_BY_PREFIX, RULES, SENSITIVE_WORDS,
  classify, actionFor, isSelfService, policyFor, check, effective, invalidate, catalogue, assertCanGrant, assertAdminFloor,
};
