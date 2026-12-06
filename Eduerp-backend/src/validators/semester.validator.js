const { body, param, query } = require('express-validator');

const fields = (optional) => [
  body('course_id')[optional ? 'optional' : 'exists']().isInt({ min: 1 }).withMessage('Select a valid course.'),
  body('name')[optional ? 'optional' : 'exists']().isString().trim().isLength({ min: 1, max: 50 }).withMessage('Name must be 1–50 characters.'),
  body('semester_number')[optional ? 'optional' : 'exists']().isInt({ min: 1, max: 65535 }).withMessage('Enter a valid semester number.'),
  body('start_date')[optional ? 'optional' : 'exists']().isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Use a valid start date in YYYY-MM-DD format.'),
  body('end_date')[optional ? 'optional' : 'exists']().isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Use a valid end date in YYYY-MM-DD format.'),
  body('status').optional().isIn(['active', 'inactive'])
];
const id = param('id').isInt({ min: 1 }).withMessage('Invalid ID.');
const list = [query('search').optional().isString(), query('courseId').optional().isInt({ min: 1 }), query('status').optional().isIn(['active', 'inactive']), query('page').optional().isInt({ min: 1 }), query('limit').optional().isInt({ min: 1, max: 100 }), query('sortBy').optional().isIn(['name', 'semester_number', 'start_date', 'created_at']), query('sortOrder').optional().isIn(['asc', 'desc'])];
list.push(query('academicYearId').optional().isInt({ min: 1 }));
module.exports = { create: fields(false), update: [id, ...fields(true)], list, id };
