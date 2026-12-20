const router=require('express').Router(),{body,param,query}=require('express-validator'),c=require('../controllers/attendance.controller'),policyController=require('../controllers/attendancePolicy.controller'),{authenticate,authorize}=require('../middleware/session');
router.use(authenticate);
const page=[query('page').optional().isInt({min:1}).toInt(),query('limit').optional().isInt({min:1,max:100}).toInt()];
const filters=[...page,...['academic_year_id','course_id','semester_id','section_id','allocation_id'].map(key=>query(key).optional().isInt({min:1}).toInt()),query('status').optional().isIn(['active','archived']),query('date').optional().isISO8601({strict:true}).matches(/^\d{4}-\d{2}-\d{2}$/),query('search').optional().isString().trim().isLength({max:100}),query('sortBy').optional().isIn(['date','subject','course']),query('sortOrder').optional().isIn(['asc','desc']),...['date_from','date_to'].map(key=>query(key).optional().isISO8601({strict:true}).matches(/^\d{4}-\d{2}-\d{2}$/))];
const records=[body('records').isArray({min:1,max:1000}),body('records.*.student_id').isInt({min:1}).toInt(),body('records.*.status').isIn(['present','absent','late','excused'])];
const id=[param('id').isInt({min:1}).toInt()];
router.get('/allocations',authorize('admin','faculty'),filters,c.allocations);
router.get('/roster',authorize('admin','faculty'),[query('allocation_id').isInt({min:1}).toInt()],c.roster);
router.get('/summary',authorize('admin','faculty','student'),filters,c.summary);
router.get('/report',authorize('admin','faculty','student'),[...page,...['academic_year_id','department_id','course_id','semester_id'].map(key=>query(key).isInt({min:1}).toInt()),...['section_id','batch_id','subject_id'].map(key=>query(key).optional().isInt({min:1}).toInt()),...['date_from','date_to'].map(key=>query(key).optional().isISO8601({strict:true}).matches(/^\d{4}-\d{2}-\d{2}$/)),query('date_to').optional().custom((v,{req})=>!req.query.date_from||v>=req.query.date_from)],c.report);
router.get('/sessions',authorize('admin','faculty','student'),filters,c.list);
router.get('/sessions/:id/corrections',authorize('admin','faculty'),id,c.corrections);
router.get('/sessions/:id',authorize('admin','faculty','student'),id,c.get);
router.post('/sessions',authorize('admin','faculty'),[body('allocation_id').isInt({min:1}).toInt(),body('session_date').isISO8601({strict:true}).matches(/^\d{4}-\d{2}-\d{2}$/),body('timetable_entry_id').optional().isInt({min:1}).toInt(),...records],c.save);
router.patch('/sessions/:id',authorize('admin','faculty'),[...id,...records,body('reason').optional().isString().trim().isLength({min:1,max:500})],c.save);
router.post('/sessions/:id/bulk',authorize('admin','faculty'),[...id,body('records').isArray({min:1,max:1000}),body('records.*.studentId').isInt({min:1}).toInt(),body('records.*.status').isIn(['present','absent','late','excused'])],c.bulkMarkAttendance);
router.post('/sessions/:id/:action',authorize('admin'),[...id,param('action').isIn(['archive','restore'])],c.setStatus);

// ─── New routes (attendance backend step) ────────────────────────────────────
router.get('/student/:studentId',authorize('admin','faculty','student'),[param('studentId').isInt({min:1}).toInt()],c.getStudentAttendance);
router.get('/subject/:subjectId',authorize('admin','faculty'),[param('subjectId').isInt({min:1}).toInt(),query('academicYearId').isInt({min:1}).toInt(),query('sectionId').optional().isInt({min:1}).toInt(),query('courseId').optional().isInt({min:1}).toInt()],c.getSubjectAttendance);
router.patch('/correct/:recordId',authorize('admin','faculty'),[param('recordId').isInt({min:1}).toInt(),body('status').isIn(['present','absent','late','excused']),body('reason').isString().trim().isLength({min:1,max:500})],c.correctAttendance);
router.get('/policy',policyController.getPolicyHandler);
router.get('/eligibility',authorize('admin','faculty','student'),[query('studentId').isInt({min:1}).toInt(),query('subjectId').isInt({min:1}).toInt(),query('academicYearId').isInt({min:1}).toInt()],policyController.checkEligibilityHandler);

module.exports=router;
