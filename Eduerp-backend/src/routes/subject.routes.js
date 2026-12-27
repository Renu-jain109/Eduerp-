const router=require('express').Router(),c=require('../controllers/subject.controller'),v=require('../validators/subject.validator');const {authenticate,authorize}=require('../middleware/session');
router.use(authenticate,authorize('admin'));
router.get('/',v.list,c.list);router.get('/:id',v.id,c.get);router.post('/',v.create,c.save);router.post('/mappings/bulk',v.bulkMapping,c.bulkMapping);router.patch('/:id',v.update,c.save);router.delete('/:id',v.id,c.archive);router.post('/:id/restore',v.id,c.restore);router.post('/:id/mappings',v.mapping,c.mapping);router.patch('/:id/mappings/:mappingId',v.mappingStatus,c.mappingStatus);
module.exports=router;
