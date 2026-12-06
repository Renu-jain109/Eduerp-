export interface FacultyInput { full_name:string; email:string; mobile?:string|null; department_id:number; designation_id?:number|null; designation?:string; qualification:string; joining_date:string; employment_status:'active'|'on_leave'|'resigned'|'inactive'; }
export interface Faculty extends FacultyInput { designation:string; designation_id?:number|null; id:number; identity_id:number; faculty_code:string; status:'active'|'inactive'; department_name?:string; }

