export interface SubjectInput { code:string; name:string; department_id:number; description?:string; credits:number; subject_type:'theory'|'practical'|'theory_practical'; status?:'active'|'inactive'; }
export interface CurriculumMapping { id:number; course_id:number; semester_id:number; is_elective:boolean|number; status:'active'|'inactive'; }
export interface Subject extends SubjectInput { id:number; department_name?:string; mappings?:CurriculumMapping[]; }
