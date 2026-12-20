'use strict';
const { body, query, param } = require('express-validator');
const { SCOPES } = require('../models/rolesPermissions.model');

const id = param('id').isInt({ min: 1 });
const permissions = body('permissions').optional().isArray({ max: 200 }).withMessage('Permissions must be a list.');
const permissionItems = [
  body('permissions.*.group_id').isInt({ min: 1 }),
  body('permissions.*.can_view').optional().isBoolean(),
  body('permissions.*.can_create').optional().isBoolean(),
  body('permissions.*.can_edit').optional().isBoolean(),
  body('permissions.*.can_delete').optional().isBoolean(),
  body('permissions.*.can_approve').optional().isBoolean(),
  body('permissions.*.can_publish').optional().isBoolean(),
  body('permissions.*.can_export').optional().isBoolean(),
];

const fields = (isUpdate) => {
  const opt = (chain) => (isUpdate ? chain.optional() : chain.exists().withMessage('This field is required.'));
  return [
    opt(body('name')).bail().isString().trim().isLength({ min: 2, max: 80 }).withMessage('Name must be 2 to 80 characters.'),
    body('description').optional({ nullable: true }).isString().trim().isLength({ max: 500 }).withMessage('Description can have up to 500 characters.'),
    opt(body('scope')).bail().isIn(SCOPES).withMessage('Select a supported scope.'),
    body('status').optional().isIn(['active', 'inactive']),
  ];
};

module.exports = {
  id,
  list: [
    query('search').optional().isString().isLength({ max: 100 }),
    query('status').optional().isIn(['active', 'inactive']),
    query('scope').optional().isIn(SCOPES),
    query('sortBy').optional().isIn(['name', 'users', 'updated']),
    query('sortOrder').optional().isIn(['asc', 'desc']),
    query('page').optional().isInt({ min: 1 }),
    query('limit').optional().isInt({ min: 1, max: 100 }),
  ],
  activity: [query('limit').optional().isInt({ min: 1, max: 50 })],
  create: [...fields(false), permissions, ...permissionItems],
  update: [id, ...fields(true)],
  setPermissions: [id, body('permissions').isArray({ max: 200 }).withMessage('Permissions must be a list.'), ...permissionItems],
  duplicate: [id, body('name').optional().isString().trim().isLength({ min: 2, max: 80 })],
};
