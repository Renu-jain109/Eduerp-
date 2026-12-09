const router=require('express').Router(),c=require('../controllers/faculty.controller'),v=require('../validators/faculty.validator');const {authenticate,authorize}=require('../middleware/session');
router.get('/me/students',authenticate,authorize('faculty'),async (req,res,next) => {
  try { res.set('Cache-Control','private, no-store'); res.json({ success:true,data:await require('../models/facultyStudents.model').list(req.auth.id) }); }
  catch (error) { next(error); }
});
router.use(authenticate,authorize('admin'));router.get('/',v.list,c.list);router.get('/:id',v.id,c.get);router.post('/',v.create,c.save);router.patch('/:id',v.update,c.save);router.delete('/:id',v.id,c.archive);router.post('/:id/restore',v.id,c.restore);module.exports=router;
