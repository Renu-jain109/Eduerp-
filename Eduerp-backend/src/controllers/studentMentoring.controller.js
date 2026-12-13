'use strict';
const model = require('../models/studentMentoring.model');
const { validationResult } = require('express-validator');

const actorOf = (req) => ({ id: req.auth?.id || null, name: req.auth?.name || null });

function handler(fn) {
  return async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Validation failed.', errors: errors.array() });
    try {
      await fn(req, res);
    } catch (e) {
      if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'Student mentoring setup is pending. Run the 127_student_mentoring migration.' });
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ success: false, message: e.status ? e.message : 'Internal server error.' });
    }
  };
}

const ok = (res, data, message, code = 200) => res.status(code).json({ success: true, ...(message ? { message } : {}), data });

module.exports = {
  options: handler(async (req, res) => ok(res, await model.options())),
  students: handler(async (req, res) => ok(res, await model.students(req.query))),
  summary: handler(async (req, res) => ok(res, await model.summary(req.query))),
  reports: handler(async (req, res) => ok(res, await model.reports(req.query))),
  list: handler(async (req, res) => res.json({ success: true, ...(await model.list(req.query)) })),
  exportRows: handler(async (req, res) => res.json({ success: true, ...(await model.list({ ...req.query, page: 1, limit: 5000 })) })),
  get: handler(async (req, res) => ok(res, await model.detail(req.params.id))),
  create: handler(async (req, res) => ok(res, await model.getCase(await model.createCase(req.body, actorOf(req))), 'Mentoring case opened.', 201)),
  update: handler(async (req, res) => ok(res, await model.getCase(await model.updateCase(req.params.id, req.body, actorOf(req))), 'Mentoring case updated.')),
  transition: (name, message) => handler(async (req, res) => ok(res, await model.getCase(await model.transition(req.params.id, name, req.body, actorOf(req))), message)),
  sessions: handler(async (req, res) => res.json({ success: true, ...(await model.listSessions(req.query)) })),
  createSession: handler(async (req, res) => ok(res, await model.getSession(await model.createSession(req.body, actorOf(req))), 'Session saved.', 201)),
  updateSession: handler(async (req, res) => ok(res, await model.getSession(await model.updateSession(req.params.id, req.body, actorOf(req))), 'Session updated.')),
  plans: handler(async (req, res) => res.json({ success: true, ...(await model.listPlans(req.query)) })),
  createPlan: handler(async (req, res) => ok(res, await model.getPlan(await model.createPlan(req.body, actorOf(req))), 'Action added.', 201)),
  updatePlan: handler(async (req, res) => ok(res, await model.getPlan(await model.updatePlan(req.params.id, req.body, actorOf(req))), 'Action updated.')),
  activity: handler(async (req, res) => res.json({ success: true, ...(await model.activity(req.query)) })),
};
