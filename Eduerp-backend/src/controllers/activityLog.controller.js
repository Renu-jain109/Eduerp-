const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { validationResult, matchedData } = require('express-validator');
const ActivityLog = require('../models/activityLog.model');

function checkedQuery(req, res) {
  const errors = validationResult(req);
  if (errors.isEmpty()) return matchedData(req, { locations: ['query'] });
  res.status(400).json({ success: false, message: 'Check your audit filters.', errors: errors.array().map(({ path, msg }) => ({ path, msg })) });
  return null;
}

function handleError(error, res, next) {
  if (error.status === 503 && !res.headersSent) return res.status(503).json({ success: false, message: error.message });
  return next(error);
}

async function list(req, res, next) {
  const query = checkedQuery(req, res);
  if (!query) return;
  try {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const { data, total } = await ActivityLog.list({ ...query, page, limit });
    res.json({ success: true, data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) { handleError(error, res, next); }
}

async function summary(_req, res, next) {
  try { res.json({ success: true, data: await ActivityLog.summary() }); }
  catch (error) { handleError(error, res, next); }
}

async function filters(_req, res, next) {
  try { res.json({ success: true, data: await ActivityLog.filters() }); }
  catch (error) { handleError(error, res, next); }
}

function csvRow(fields) {
  return fields.map(value => {
    const text = value instanceof Date ? value.toISOString() : String(value ?? '');
    const safe = /^[\t\r\n]|^[\s\u0000-\u001f]*[=+\-@]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(',') + '\r\n';
}

async function csv(req, res, next) {
  const query = checkedQuery(req, res);
  if (!query) return;
  let connection;
  try {
    const exportContext = await ActivityLog.openExport();
    connection = exportContext.connection;
    async function* lines() {
      yield '\uFEFF' + csvRow(['Timestamp', 'Performer', 'Role', 'Role source', 'Module', 'Action', 'Status', 'Description']);
      for await (const row of ActivityLog.exportRows(query, connection, exportContext.metadata)) {
        yield csvRow([row.created_at, row.performer_name, row.role, row.role_source, row.module, row.action, row.status, row.description]);
      }
    }
    res.attachment('eduerp-audit-logs.csv');
    res.type('text/csv; charset=utf-8');
    await pipeline(Readable.from(lines()), res);
  } catch (error) {
    if (!res.headersSent && !res.destroyed) handleError(error, res, next);
    else if (!res.destroyed) res.destroy(error);
  } finally {
    if (connection) {
      try { await connection.rollback(); }
      catch { connection.destroy(); }
      finally { connection.release(); }
    }
  }
}

module.exports = { list, summary, filters, csv };
