'use strict';
const { GROUP_BY_PREFIX } = require('./permissions');

/** Tag every request under a mapped prefix with its permission group. authorize() in session.js does the check. */
function gate(group) {
  return function permissionGate(req, res, next) { req.permissionGroup = group; next(); };
}

/** Call once in app.js before the routers are mounted. */
function mount(app) {
  for (const [prefix, group] of Object.entries(GROUP_BY_PREFIX)) app.use(prefix, gate(group));
}

module.exports = { gate, mount };
