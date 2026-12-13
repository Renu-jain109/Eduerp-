'use strict';
const model = require('../models/facultyResponsibility.model');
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
    res.status(201).json({ success: true, message: 'Responsibility assigned.', data: await model.get(id) });
  }),
  update: handler(async (req, res) => {
    const id = await model.update(req.params.id, req.body, actorOf(req));
    res.json({ success: true, message: 'Responsibility updated.', data: await model.get(id) });
  }),
  transition: (name, message) => handler(async (req, res) => {
    const id = await model.transition(req.params.id, name, actorOf(req));
    res.json({ success: true, message, data: await model.get(id) });
  }),
  bulk: handler(async (req, res) => res.json({ success: true, data: await model.bulk(req.body.action, req.body.ids, actorOf(req)) })),
  workload: handler(async (req, res) => res.json({ success: true, ...(await model.workload(req.query)) })),
  schedules: handler(async (req, res) => res.json({ success: true, ...(await model.listSchedules(req.query)) })),
  createSchedule: handler(async (req, res) => {
    const id = await model.createSchedule(req.body, actorOf(req));
    res.status(201).json({ success: true, message: 'Duty scheduled.', data: await model.getSchedule(id) });
  }),
  updateSchedule: handler(async (req, res) => {
    const id = await model.updateSchedule(req.params.id, req.body, actorOf(req));
    res.json({ success: true, message: 'Duty updated.', data: await model.getSchedule(id) });
  }),
  history: handler(async (req, res) => res.json({ success: true, ...(await model.history(req.query)) })),
};
