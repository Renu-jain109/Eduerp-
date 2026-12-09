const { body, param, query } = require('express-validator');

const listNoticeValidator = [
  query('search').optional().isString(),
  query('status').optional().isIn(['draft','published','live','scheduled','expired','archived']),
  query('department_id').optional().isInt({ min:1 }).toInt(),
  query('audience').optional().isIn(['all','students','faculty','parents']),
  query('priority').optional().isIn(['normal','important','urgent']),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('sortBy').optional().isIn(['title','publish_date','created_at','priority']),
  query('sortOrder').optional().isIn(['asc','desc'])
];

const createNoticeValidator = [
  body('title').isString().trim().notEmpty().withMessage('Title is required.'),
  body('description').isString().trim().notEmpty().withMessage('Description is required.'),
  body('audience').optional().isIn(['all','students','faculty','parents']),
  body('priority').optional().isIn(['normal','important','urgent']),
  body('publish_date').isISO8601().withMessage('Valid publish date required.'),
  body('expires_at').optional({ nullable: true }).isISO8601().withMessage('Valid expiry date required.'),
  body('status').optional().isIn(['draft','published','archived'])
];

const updateNoticeValidator = [
  param('id').isInt({ min: 1 }).toInt(),
  body('title').optional().isString().trim().notEmpty(),
  body('description').optional().isString().trim().notEmpty(),
  body('audience').optional().isIn(['all','students','faculty','parents']),
  body('priority').optional().isIn(['normal','important','urgent']),
  body('publish_date').optional().isISO8601(),
  body('expires_at').optional({ nullable: true }).isISO8601().withMessage('Valid expiry date required.'),
  body('status').optional().isIn(['draft','published','archived'])
];

module.exports = { listNoticeValidator, createNoticeValidator, updateNoticeValidator };
