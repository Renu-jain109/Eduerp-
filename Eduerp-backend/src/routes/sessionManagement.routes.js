const router = require('express').Router();
const { query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const Model = require('../models/sessionManagement.model');

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Please check the request details.', errors: errors.array() });
  next();
};

router.use(authenticate, authorize('admin'));

router.get('/overview',
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 50 }).toInt(),
  query('search').optional().isString().trim().isLength({ max: 50 }),
  query('lifecycle').optional({ values: 'falsy' }).isIn(Model.LIFECYCLES),
  query('term').optional({ values: 'falsy' }).isIn(Model.TERMS),
  query('sortBy').optional().isIn(['start_date', 'end_date', 'name']),
  query('sortOrder').optional().isIn(['asc', 'desc']),
  validate,
  async (req, res) => {
    try {
      res.json({ success: true, ...(await Model.overview(req.query)) });
    } catch (error) {
      res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Unable to load session management.' });
    }
  });

module.exports = router;
