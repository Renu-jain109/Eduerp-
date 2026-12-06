export interface DesignationInput { code:string; name:string; category:string; hierarchy_rank:number|null; academic_level:string|null; description:string|null; status:'active'|'inactive'; }
export interface Designation extends DesignationInput { id:number; assigned_faculty:number; }
export interface DesignationFaculty { id:number; faculty_code:string; full_name:string; department_name:string; status:string; employment_status:string; }
export interface DesignationPage { success:boolean; data:Designation[]; pagination:{page:number;limit:number;total:number;totalPages:number}; }
export interface DesignationSummary { total:number; active:number; inactive:number; assigned_faculty:number; }
