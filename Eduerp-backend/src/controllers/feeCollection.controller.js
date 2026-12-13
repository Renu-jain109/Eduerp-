'use strict';
const model = require('../models/feeCollection.model');
const { validationResult } = require('express-validator');

const actorOf = (req) => ({ id: req.auth?.id || null, name: req.auth?.name || null, role: req.auth?.role });
const dueGeneration = require('../services/feeDueGeneration.service');
const ledger = require('../services/feeLedger.service');

function handler(fn) {
  return async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Validation failed.', errors: errors.array() });
    try {
      await fn(req, res);
    } catch (e) {
      if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'Unified fee collection storage is not deployed.' });
      if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'This record already exists.' });
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ success: false, message: e.status ? e.message : 'Internal server error.' });
    }
  };
}

const ok = (res, data, message, code = 200) => res.status(code).json({ success: true, ...(message ? { message } : {}), data });
const flag = (v) => v === '1' || v === 'true' || v === true;

module.exports = {
  options: handler(async (req, res) => ok(res, await model.options())),
  summary: handler(async (req, res) => ok(res, await model.summary(req.query))),
  students: handler(async (req, res) => ok(res, await model.students({ ...req.query, with_dues: flag(req.query.with_dues) }))),
  studentDues: handler(async (req, res) => ok(res, await model.openDuesOf(req.params.studentId))),
  list: handler(async (req, res) => res.json({ success: true, ...(await model.listPayments(req.query)) })),
  exportRows: handler(async (req, res) => res.json({ success: true, ...(await model.listPayments({ ...req.query, page: 1, limit: 5000 })) })),
  get: handler(async (req, res) => ok(res, await model.paymentDetail(req.params.id))),
  create: handler(async (req, res) => { const stamp = String(req.body.paid_at || '').replace('T', ' '); const result = await ledger.collect({ ...req.body, paid_at: stamp.length === 16 ? `${stamp}:00` : stamp }, actorOf(req)); return ok(res, await model.getPayment(result.id), 'Payment collected.', 201); }),
  update: handler(async (req, res) => ok(res, await model.getPayment(await model.updatePayment(req.params.id, req.body, actorOf(req))), 'Payment updated.')),
  reverse: handler(async (req, res) => { await ledger.reverse(req.params.id, req.body.reason, 'reversed', actorOf(req)); return ok(res, await model.getPayment(req.params.id), 'Payment reversed.'); }),
  reconcile: handler(async (req, res) => ok(res, await model.reconcile(req.body.ids, req.body.reconciled, actorOf(req)))),
  reconciliationSummary: handler(async (req, res) => ok(res, await model.reconciliationSummary(req.query))),
  dues: handler(async (req, res) => res.json({ success: true, ...(await model.listDues(req.query)) })),
  createDue: handler(async (req, res) => ok(res, await model.getDue(await model.createDue(req.body, actorOf(req))), 'Due added.', 201)),
  generateDue: handler(async (req, res) => ok(res, await model.getDue(await dueGeneration.generate(req.body, actorOf(req))), 'Due generated.', 201)),
  updateDue: handler(async (req, res) => ok(res, await model.getDue(await model.updateDue(req.params.id, req.body, actorOf(req))), 'Due updated.')),
  cancelDue: handler(async (req, res) => ok(res, await model.getDue(await model.cancelDue(req.params.id, actorOf(req))), 'Due cancelled.')),
  log: handler(async (req, res) => res.json({ success: true, ...(await model.log(req.query)) })),
};
