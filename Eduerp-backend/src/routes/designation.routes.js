const router=require('express').Router(),c=require('../controllers/designation.controller'),v=require('../validators/designation.validator');
const {authenticate,authorize}=require('../middleware/session');
router.use(authenticate,authorize('admin'));
router.get('/',v.list,c.list);router.get('/summary',c.summary);router.get('/categories',c.categories);router.get('/:id/faculty',v.id,c.faculty);router.get('/:id',v.id,c.get);router.post('/',v.create,c.save);router.patch('/:id',v.update,c.save);
module.exports=router;
