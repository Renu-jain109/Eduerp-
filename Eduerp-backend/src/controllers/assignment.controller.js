'use strict';
const model = require('../models/assignment.model');
const { validationResult } = require('express-validator');

const actorOf = (req) => ({ id: req.auth?.id || null, name: req.auth?.name || null });

function handler(fn) {
  return async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Validation failed.', errors: errors.array() });
    try {
      await fn(req, res);
    } catch (e) {
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ success: false, message: e.status ? e.message : 'Internal server error.' });
    }
  };
}

module.exports = {
  options: handler(async (req, res) => res.json({ success: true, data: await model.options() })),
  summary: handler(async (req, res) => res.json({ success: true, data: await model.summary(req.query) })),
  list: handler(async (req, res) => res.json({ success: true, ...(await model.list(req.query)) })),
  exportRows: handler(async (req, res) => res.json({ success: true, ...(await model.list({ ...req.query, page: 1, limit: 5000 })) })),
  get: handler(async (req, res) => res.json({ success: true, data: await model.get(req.params.id) })),
  create: handler(async (req, res) => {
    const id = await model.create(req.body, actorOf(req));
    res.status(201).json({ success: true, message: 'Assignment saved.', data: await model.get(id) });
  }),
  update: handler(async (req, res) => {
    const id = await model.update(req.params.id, req.body, actorOf(req));
    res.json({ success: true, message: 'Assignment updated.', data: await model.get(id) });
  }),
  transition: (name, message) => handler(async (req, res) => {
    const id = await model.setStatus(req.params.id, name, actorOf(req));
    res.json({ success: true, message, data: await model.get(id) });
  }),
  remove: handler(async (req, res) => {
    await model.remove(req.params.id, actorOf(req));
    res.json({ success: true, message: 'Assignment deleted.' });
  }),
  submissions: handler(async (req, res) => res.json({ success: true, ...(await model.listSubmissions(req.query)) })),
  students: handler(async (req, res) => res.json({ success: true, data: await model.eligibleStudents(req.query) })),
  addSubmission: handler(async (req, res) => {
    const id = await model.addSubmission(req.params.id, req.body, actorOf(req));
    res.status(201).json({ success: true, message: 'Submission recorded.', data: await model.getSubmission(id) });
  }),
  evaluate: handler(async (req, res) => {
    const id = await model.evaluate(req.params.id, req.body, actorOf(req));
    res.json({ success: true, message: 'Evaluation saved.', data: await model.getSubmission(id) });
  }),
  reopenSubmission: handler(async (req, res) => {
    const id = await model.reopenSubmission(req.params.id, actorOf(req));
    res.json({ success: true, message: 'Submission sent back for review.', data: await model.getSubmission(id) });
  }),
  removeSubmission: handler(async (req, res) => {
    await model.removeSubmission(req.params.id, actorOf(req));
    res.json({ success: true, message: 'Submission removed.' });
  }),
  reports: handler(async (req, res) => res.json({ success: true, data: await model.reports() })),
  audit: handler(async (req, res) => res.json({ success: true, ...(await model.audit(req.query)) })),
};
