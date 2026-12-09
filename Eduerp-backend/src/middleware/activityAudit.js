const ActivityLog = require('../models/activityLog.model');

// Record selected mutations without capturing request bodies or credentials.
const modules = new Set(['academic-years','departments','designations','courses','semesters','sections','batches','subjects','faculty','students','parents','user-accounts','subject-allocations','attendance','timetable']);
module.exports = function activityAudit(req, res, next) {
  const send = res.json.bind(res);
  res.json = function auditedJson(payload) {
    const parts = req.originalUrl.split('?')[0].split('/').filter(Boolean);
    if (parts[0] === 'api') parts.shift();
    const resource = parts[0], tail = parts[parts.length - 1];
    const supportedPortal = req.auth?.role === 'admin' ? modules.has(resource)
      : req.auth?.role === 'faculty' && ['attendance','syllabus'].includes(resource);
    if (!supportedPortal || !['POST','PATCH','PUT','DELETE'].includes(req.method)) return send(payload);
    if (resource === 'timetable') return send(payload);
    // Existing controllers already record these actions.
    if (resource === 'students' && ['admission-requests', 'imports', 'reports'].includes(parts[1])) return send(payload);
    if ((resource === 'students' && ((req.method === 'POST' && parts.length === 1) || req.method === 'PATCH' || tail === 'archive')) || (resource === 'parents' && req.method === 'POST' && parts.length === 1)) return send(payload);
    let action = req.method === 'POST' ? 'created' : req.method === 'DELETE' ? 'archived' : 'updated';
    if (resource === 'designations' && req.method === 'PATCH' && req.body?.status === 'inactive') action = 'archived';
    else if (resource === 'designations' && req.method === 'PATCH' && req.body?.status === 'active') action = 'activated';
    else if (tail === 'archive') action = 'archived';
    else if (tail === 'restore') action = 'restored';
    else if (tail === 'suspend') action = 'suspended';
    else if (tail === 'reactivate') action = 'reactivated';
    else if (tail === 'link-student') action = 'linked';
    else if (parts.includes('unlink-student')) action = 'unlinked';
    else if (resource === 'subjects' && parts.includes('mappings') && req.method === 'PATCH' && req.body?.status === 'inactive') action = 'archived';
    else if (resource === 'subjects' && parts.includes('mappings') && req.method === 'PATCH' && req.body?.status === 'active') action = 'restored';
    const module = resource === 'sections' || resource === 'batches' ? 'sections-batches' : resource === 'subject-allocations' ? 'subject-allocation' : resource;
    if (res.statusCode >= 400 || payload?.success === false) {
      // Authorization denials are recorded by the role guard. Validation errors are not operational failures.
      if (res.statusCode < 500) return send(payload);
      return ActivityLog.record({ userId: req.auth.id, performerName: req.auth.name, role: req.auth.role,
        module, action, outcome: 'failed', description: 'A ' + module + ' operation failed.',
        ...ActivityLog.requestContext(req) }).then(() => send(payload));
    }
    if (res.statusCode < 200 || res.statusCode >= 300) return send(payload);
    const entityId = Number(parts[1]) || Number(payload?.data?.id) || null;
    const candidate = payload?.data?.name ?? payload?.data?.full_name ?? payload?.data?.subject_name;
    const entityLabel = typeof candidate === 'string' ? candidate.slice(0, 255) : null;
    const description = req.hodChange && module === 'departments' ? `departments${entityLabel ? `: ${entityLabel}` : ''}: HOD ${req.hodChange}.` : `${module.replaceAll('-', ' ')}${entityLabel ? `: ${entityLabel}` : ''} ${action}.`;
    const changes = module === 'user-accounts' && ['suspended','reactivated'].includes(action)
      ? { previousValues: { account_state: action === 'suspended' ? 'active' : 'suspended' },
        updatedValues: { account_state: action === 'suspended' ? 'suspended' : 'active' } }
      : {};
    return ActivityLog.record({userId:req.auth.id,performerName:req.auth.name,role:req.auth.role,module,action,entityId,entityLabel,description,
      ...ActivityLog.requestContext(req), ...changes}).then(() => send(payload));
  };
  next();
};
