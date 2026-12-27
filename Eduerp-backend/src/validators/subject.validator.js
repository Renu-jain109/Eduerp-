const {body,query,param}=require('express-validator');
const id=param('id').isInt({min:1});
const fields=optional=>[
 body('code')[optional?'optional':'exists']().isString().trim().isLength({min:1,max:30}),
 body('name')[optional?'optional':'exists']().isString().trim().isLength({min:1,max:150}),
 body('department_id')[optional?'optional':'exists']().isInt({min:1}),
 body('description').optional({nullable:true}).isString(),
 body('credits')[optional?'optional':'exists']().isFloat({min:0,max:999.9}),
 body('subject_type')[optional?'optional':'exists']().isIn(['theory','practical','theory_practical']),
 body('status').optional().isIn(['active','inactive'])
];
const list=[query('search').optional().isString(),query('department_id').optional().isInt({min:1}),query('course_id').optional().isInt({min:1}),query('semester_id').optional().isInt({min:1}),query('status').optional().isIn(['active','inactive']),query('page').optional().isInt({min:1}),query('limit').optional().isInt({min:1,max:100}),query('sortBy').optional().isIn(['name','code','created_at']),query('sortOrder').optional().isIn(['asc','desc'])];
const mapping=[id,body('course_id').isInt({min:1}),body('semester_id').isInt({min:1}),body('is_elective').isBoolean().toBoolean()];
const bulkMapping=[
 body('subject_ids').custom(ids=>Array.isArray(ids)&&ids.length>0&&ids.length<=50&&ids.every(value=>Number.isSafeInteger(value)&&value>0)&&new Set(ids).size===ids.length).withMessage('Select between 1 and 50 distinct subjects.'),
 body('course_id').isInt({min:1,max:Number.MAX_SAFE_INTEGER}).toInt(),
 body('semester_id').isInt({min:1,max:Number.MAX_SAFE_INTEGER}).toInt(),
 body('is_elective').isBoolean({strict:true})
];
const mappingStatus=[id,param('mappingId').isInt({min:1}),body('status').optional().isIn(['active','inactive']),body('is_elective').optional().isBoolean().toBoolean(),body().custom(value=>value && (value.status !== undefined || value.is_elective !== undefined))];
module.exports={id,list,create:fields(false),update:[id,...fields(true)],mapping,bulkMapping,mappingStatus};
