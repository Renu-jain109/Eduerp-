const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const { body, matchedData, validationResult } = require('express-validator');
const { supported } = require('../models/academicTransaction');
const admissions = require('../models/publicAdmissions.model');

const limiter = limit => rateLimit({
  windowMs: 15 * 60 * 1000, limit, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Please wait and try again.' }
});
const text = (field, max, optional = false) => {
  const check = body(field);
  if (optional) check.optional({ values: 'null' });
  return check.isString().bail().trim().isLength({ min: 1, max }).withMessage('Enter between 1 and ' + max + ' characters.');
};
const phone = (field, optional = false) => text(field, 32, optional).bail()
  .matches(/^\+?[\d ().-]+$/).bail().custom(value => /^\d{7,15}$/.test(value.replace(/\D/g, '')))
  .withMessage('Enter a phone number with 7 to 15 digits.');
const numericId = field => body(field).custom(value => typeof value === 'number' || typeof value === 'string')
  .withMessage('Select an available option.').bail()
  .isInt({ min: 1, max: Number.MAX_SAFE_INTEGER }).withMessage('Select an available option.').toInt();

function json(req, res, next) {
  if (!req.is('application/json')) return res.status(415).json({ success: false, message: 'Send application/json.' });
  return next();
}

function handle(operation, status = 200) {
  return async (req, res, next) => {
    const errors = validationResult(req).array({ onlyFirstError: true }).map(({ path, msg }) => ({ path, msg }));
    if (errors.length) return res.status(400).json({ success: false, message: 'Check the highlighted information.', errors });
    try {
      return res.status(status).json({ success: true, data: await operation(matchedData(req, { locations: ['body'] })) });
    } catch (error) {
      return supported(error, res, next);
    }
  };
}

router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.get('/options', limiter(60), handle(admissions.options));
router.post('/applications', limiter(8), json, [
  text('full_name', 150), text('email', 254).bail().isEmail().withMessage('Enter a valid email address.'),
  phone('mobile'), numericId('course_id'), numericId('academic_year_id'),
  text('date_of_birth', 10).bail().matches(/^\d{4}-\d{2}-\d{2}$/).bail().isISO8601({ strict: true }).bail()
    .custom(value => value >= '1000-01-01' && value <= new Date().toISOString().slice(0, 10)).withMessage('Enter a valid date of birth.'),
  text('gender', 32), text('current_address', 500), text('permanent_address', 500),
  text('guardian_name', 150), text('guardian_relationship', 64), phone('guardian_mobile'),
  text('guardian_email', 254).bail().isEmail().withMessage('Enter a valid guardian email address.'),
  text('emergency_contact_name', 150), phone('emergency_contact_mobile'),
  body('entry_type').isString().bail().isIn(['standard', 'transfer', 'external_board', 'transfer_external_board']),
  body('document_draft_id').isString().bail().isUUID(4),
  body('document_draft_token').isString().bail().matches(/^[A-Za-z0-9_-]{43}$/),
  text('previous_qualification', 150, true), text('previous_institution', 150, true)
], handle(admissions.submit, 201));
router.post('/track', limiter(20), json, [
  text('application_number', 28).bail().toUpperCase().matches(/^APP-[A-F0-9]{24}$/),
  text('tracking_code', 32).bail().matches(/^[A-Za-z0-9_-]{32}$/)
], handle(input => admissions.track(input.application_number, input.tracking_code)));

module.exports = router;
