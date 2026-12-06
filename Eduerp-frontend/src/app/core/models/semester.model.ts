export interface Semester { id:number; name:string; course_id:number; semester_number:number|null; start_date:string; end_date:string; status:'active'|'inactive'; }
export type SemesterInput=Omit<Semester,'id'>;
export interface SemesterDirectoryRecord extends Semester {
  course_name?: string;
  course_code?: string;
  curriculum_credits?: string | number;
  mapped_subject_count?: number;
}

export interface SemesterSummary {
  totals: { all: number; active: number; inactive: number; linked: number };
  courses: { id: number; name: string; code: string; total: number }[];
}
