const router=require('express').Router(),c=require('../controllers/faculty.controller'),v=require('../validators/faculty.validator');const {authenticate,authorize}=require('../middleware/session');
router.get('/me/students',authenticate,authorize('faculty'),async (req,res,next) => {
  try { res.set('Cache-Control','private, no-store'); res.json({ success:true,data:await require('../models/facultyStudents.model').list(req.auth.id) }); }
  catch (error) { next(error); }
});
router.use(authenticate,authorize('admin'));router.get('/',v.list,c.list);router.get('/:id',v.id,c.get);router.post('/',v.create,c.save);router.patch('/:id',v.update,c.save);router.delete('/:id',v.id,c.archive);router.post('/:id/restore',v.id,c.restore);
// Read-only detail views for the Faculty Management dialog (admin only, via the guard above).
const detail=require('../controllers/facultyDetail.controller'),dv=require('../validators/facultyDetail.validator');
router.get('/:id/roster',dv.roster,detail.roster);
router.get('/:id/activity',dv.activity,detail.activity);
module.exports=router;
