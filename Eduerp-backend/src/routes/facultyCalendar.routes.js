const router = require('express').Router();
const { body, param, query } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const c = require('../controllers/facultyCalendar.controller');

router.use(authenticate, authorize('faculty'));

const dateQ = (name) => query(name).isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}$/);
const range = [dateQ('start'), dateQ('end'), query('academic_year_id').optional().isInt({ min: 1 }).toInt()];
const idParam = param('id').isInt({ min: 1 }).toInt();
const reminderBody = (required) => {
  const opt = (chain) => (required ? chain : chain.optional());
  return [
    opt(body('title').isString().trim().notEmpty().isLength({ max: 150 })),
    opt(body('remind_date').isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}$/)),
    body('remind_time').optional({ nullable: true, checkFalsy: true }).matches(/^([01]\d|2[0-3]):[0-5]\d$/),
    body('description').optional({ nullable: true }).isString().isLength({ max: 500 }),
  ];
};

// Read-only aggregate over existing records. Institutional events can only be changed through /api/academic-calendar (admin).
router.get('/', range, c.calendar);
router.get('/export', range, c.exportIcs);
router.get('/availability', [...range.slice(0, 2), query('allocation_id').isInt({ min: 1 }).toInt()], c.availability);

router.get('/reminders', c.listReminders);
router.post('/reminders', reminderBody(true), c.createReminder);
router.patch('/reminders/:id', [idParam, ...reminderBody(false), body('is_completed').optional().isBoolean({ strict: true })], c.updateReminder);
router.delete('/reminders/:id', idParam, c.deleteReminder);

module.exports = router;
