export interface Course { id:number; code:string; name:string; department_id:number; degree_type:string; duration_years:number; total_semesters:number; credits?:number|null; description?:string|null; status:'active'|'inactive'; }
export type CourseInput=Omit<Course,'id'>;
