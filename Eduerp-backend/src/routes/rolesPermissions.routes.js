'use strict';
const router = require('express').Router();
const c = require('../controllers/rolesPermissions.controller');
const v = require('../validators/rolesPermissions.validator');
const { authenticate, authorize } = require('../middleware/session');

router.use(authenticate, authorize('admin'));
router.get('/summary', c.summary);
router.get('/groups', c.groups);
router.get('/matrix', c.matrix);
router.get('/activity', v.activity, c.activity);
router.get('/', v.list, c.list);
router.post('/', v.create, c.create);
router.get('/:id', v.id, c.get);
router.patch('/:id', v.update, c.update);
router.put('/:id/permissions', v.setPermissions, c.setPermissions);
router.post('/:id/duplicate', v.duplicate, c.duplicate);

module.exports = router;
