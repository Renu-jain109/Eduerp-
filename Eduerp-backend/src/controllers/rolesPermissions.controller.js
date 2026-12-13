'use strict';
const model = require('../models/rolesPermissions.model');
const { validationResult } = require('express-validator');

const actorOf = (req) => ({ id: req.auth?.id || null, name: req.auth?.name || null, role: req.auth?.role || null });

function handler(fn) {
  return async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
    try {
      await fn(req, res);
    } catch (e) {
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ success: false, message: e.status ? e.message : 'Internal server error.' });
    }
  };
}

module.exports = {
  summary: handler(async (req, res) => res.json({ success: true, data: await model.summary() })),
  list: handler(async (req, res) => res.json({ success: true, ...(await model.list(req.query)) })),
  groups: handler(async (req, res) => res.json({ success: true, data: await model.groups() })),
  matrix: handler(async (req, res) => res.json({ success: true, data: await model.matrix() })),
  activity: handler(async (req, res) => res.json({ success: true, data: await model.activity(req.query.limit) })),
  get: handler(async (req, res) => res.json({ success: true, data: await model.get(req.params.id) })),
  create: handler(async (req, res) => {
    const id = await model.create(req.body, actorOf(req));
    res.status(201).json({ success: true, data: await model.get(id) });
  }),
  update: handler(async (req, res) => {
    const id = await model.update(req.params.id, req.body, actorOf(req));
    res.json({ success: true, data: await model.get(id) });
  }),
  setPermissions: handler(async (req, res) => {
    const id = await model.setPermissions(req.params.id, req.body.permissions, actorOf(req));
    res.json({ success: true, data: await model.get(id) });
  }),
  duplicate: handler(async (req, res) => {
    const id = await model.duplicate(req.params.id, req.body.name, actorOf(req));
    res.status(201).json({ success: true, data: await model.get(id) });
  }),
};
