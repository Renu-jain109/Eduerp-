const ActivityLog = require('../models/activityLog.model');

// Record successful administrative mutations without capturing request bodies or credentials.
const modules = new Set(['academic-years','departments','designations','courses','semesters','sections','batches','subjects','faculty','students','parents','user-accounts','subject-allocations','attendance']);
module.exports = function activityAudit(req, res, next) {
  const send = res.json.bind(res);
  res.json = function auditedJson(payload) {
    const parts = req.originalUrl.split('?')[0].split('/').filter(Boolean);
    if (parts[0] === 'api') parts.shift();
    const resource = parts[0], tail = parts[parts.length - 1];
    if (!modules.has(resource) || !req.auth || req.auth.role !== 'admin' || res.statusCode < 200 || res.statusCode >= 300 || payload?.success === false || !['POST','PATCH','PUT','DELETE'].includes(req.method)) return send(payload);
    // Existing controllers already record these actions.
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
    const entityId = Number(parts[1]) || Number(payload?.data?.id) || null;
    const candidate = payload?.data?.name ?? payload?.data?.full_name ?? payload?.data?.subject_name;
    const entityLabel = typeof candidate === 'string' ? candidate.slice(0, 255) : null;
    const description = req.hodChange && module === 'departments' ? `departments${entityLabel ? `: ${entityLabel}` : ''}: HOD ${req.hodChange}.` : `${module.replaceAll('-', ' ')}${entityLabel ? `: ${entityLabel}` : ''} ${action}.`;
    return ActivityLog.record({userId:req.auth.id,performerName:req.auth.name,module,action,entityId,entityLabel,description}).then(() => send(payload));
  };
  next();
};
