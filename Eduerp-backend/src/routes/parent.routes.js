// Parent Routes
const express = require('express');
const router = express.Router();
const parentController = require('../controllers/parent.controller');
const { listParentValidator, createParentValidator, updateParentValidator, linkStudentValidator } = require('../validators/parent.validator');
const { authenticate, authorize } = require('../middleware/session');

router.get('/me/children', authenticate, authorize('parent'), async (req, res, next) => {
  try {
    res.set('Cache-Control','private, no-store');
    res.json({ success:true, data:await require('../models/parent.model').children(req.auth.id) });
  } catch (error) { next(error); }
});
router.get('/me/children/:id/attendance', authenticate, authorize('parent'), async (req, res, next) => {
  if (!/^[1-9]\d*$/.test(req.params.id)) return res.status(400).json({ success:false, message:'Invalid student ID.' });
  try {
    const children = await require('../models/parent.model').children(req.auth.id);
    if (!children.some(child => Number(child.id) === Number(req.params.id))) return res.status(404).json({ success:false, message:'Student not found.' });
    const data = await require('../models/attendance.model').summary(req.auth, { student_id:Number(req.params.id) });
    res.set('Cache-Control','private, no-store');
    res.json({ success:true, data });
  } catch (error) { next(error); }
});
router.get('/me/children/:id/results', authenticate, authorize('parent'), async (req, res, next) => {
  if (!/^[1-9]\d*$/.test(req.params.id)) return res.status(400).json({ success:false, message:'Invalid student ID.' });
  try {
    const children = await require('../models/parent.model').children(req.auth.id);
    if (!children.some(child => Number(child.id) === Number(req.params.id))) return res.status(404).json({ success:false, message:'Student not found.' });
    const [data] = await require('../config/db').execute(`SELECT e.title AS examination, sub.name AS subject,
      m.marks_obtained, m.attendance_status, es.max_marks, es.passing_marks, r.published_at
      FROM examination_results r JOIN examinations e ON e.id=r.examination_id
      JOIN examination_marks m ON m.result_id=r.id
      JOIN examination_schedules es ON es.id=m.schedule_id AND es.examination_id=e.id
      JOIN course_subjects cs ON cs.id=es.course_subject_id AND cs.course_id=e.course_id AND cs.semester_id=e.semester_id
      JOIN subjects sub ON sub.id=cs.subject_id
      JOIN students st ON st.id=r.student_id
      JOIN parent_student_relationships ps ON ps.student_identity_id=st.identity_id AND ps.verified_at IS NOT NULL
      JOIN parents p ON p.identity_id=ps.parent_identity_id AND p.status='active'
      JOIN users u ON u.identity_id=p.identity_id
      WHERE u.id=? AND st.id=? AND st.status='active' AND r.status='published' AND r.published_at IS NOT NULL
        AND e.status IN ('completed','published') ORDER BY r.published_at DESC, e.id DESC, sub.name`, [req.auth.id,req.params.id]);
    res.set('Cache-Control','private, no-store'); res.json({success:true,data});
  } catch (error) { next(error); }
});
router.get('/summary', authenticate, authorize('admin'), parentController.summary);
router.get('/', authenticate, authorize('admin'), listParentValidator, parentController.list);
router.get('/:id', authenticate, authorize('admin'), parentController.getById);
router.post('/', authenticate, authorize('admin'), createParentValidator, parentController.create);
router.patch('/:id', authenticate, authorize('admin'), updateParentValidator, parentController.update);
router.post('/:id/archive', authenticate, authorize('admin'), parentController.archive);
router.post('/:id/restore', authenticate, authorize('admin'), parentController.restore);
router.post('/:id/link-student', authenticate, authorize('admin'), linkStudentValidator, parentController.linkStudent);
router.delete('/:id/unlink-student/:student_identity_id', authenticate, authorize('admin'), parentController.unlinkStudent);

module.exports = router;
