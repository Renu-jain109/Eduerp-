const { body, param, query } = require('express-validator');

const createDepartmentValidator = [
  body('code').isString().trim().isLength({ min: 1, max: 20 }).withMessage('Code must be 1–20 characters.'),
  body('name').isString().trim().isLength({ min: 1, max: 100 }).withMessage('Name must be 1–100 characters.'),
  body('description').optional({ nullable: true }).isString(),
  body('hod_faculty_id').optional({nullable:true}).isInt({min:1}).toInt().withMessage('Invalid HOD.'),
  body('department_email').optional({nullable:true,checkFalsy:true}).isEmail().isLength({max:254}).withMessage('Enter a valid department email.'),
  body('department_phone').optional({nullable:true,checkFalsy:true}).isString().trim().isLength({max:30}).matches(/^[+0-9() .-]+$/).withMessage('Enter a valid department phone.'),

  body('status').optional().isIn(['active','inactive']).withMessage('Invalid status')
];

const updateDepartmentValidator = [
  param('id').isInt().toInt().withMessage('Invalid ID'),
  body('code').optional().isString().trim().isLength({ min: 1, max: 20 }),
  body('name').optional().isString().trim().isLength({ min: 1, max: 100 }),
  body('description').optional({ nullable: true }).isString(),
  body('hod_faculty_id').optional({nullable:true}).isInt({min:1}).toInt().withMessage('Invalid HOD.'),
  body('department_email').optional({nullable:true,checkFalsy:true}).isEmail().isLength({max:254}).withMessage('Enter a valid department email.'),
  body('department_phone').optional({nullable:true,checkFalsy:true}).isString().trim().isLength({max:30}).matches(/^[+0-9() .-]+$/).withMessage('Enter a valid department phone.'),

  body('status').optional().isIn(['active','inactive'])
];

const listDepartmentValidator = [
  query('search').optional().isString(),
  query('status').optional().isIn(['active','inactive']),
  query('page').optional().isInt({min:1}).toInt(),
  query('limit').optional().isInt({min:1, max:100}).toInt(),
  query('sortBy').optional().isIn(['name','code','created_at']),
  query('sortOrder').optional().isIn(['asc','desc'])
];

module.exports = { createDepartmentValidator, updateDepartmentValidator, listDepartmentValidator };
