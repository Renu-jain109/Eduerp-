export interface StudentInput {
  full_name: string;
  email?: string | null;
  mobile?: string | null;
  department_id: number;
  course_id: number;
  academic_year_id: number;
  semester_id: number;
  section_id?: number | null;
  batch_id?: number | null;
  admission_date: string;
  enrollment_status?: 'enrolled' | 'graduated' | 'withdrawn' | 'suspended';
}
export interface Student extends StudentInput {
  id: number;
  student_id: string;
  identity_id: number;
  department_name: string;
  course_name: string;
  academic_year_name: string;
  semester_name: string;
  section_name?: string | null;
  batch_name?: string | null;
  status: 'active' | 'inactive';
  has_account: boolean;
  created_at: string;
  updated_at: string;
}
export interface StudentQuery {
  search?: string;
  department_id?: number;
  course_id?: number;
  academic_year_id?: number;
  enrollment_status?: string;
  status?: 'active' | 'inactive';
  page?: number;
  limit?: number;
  sortBy?: 'name' | 'student_id' | 'admission_date' | 'created_at';
  sortOrder?: 'asc' | 'desc';
}
export interface StudentPage { success: boolean; data: Student[]; pagination: { page: number; limit: number; total: number; totalPages: number }; }
export interface StudentResult { success: boolean; message: string; data: Student; }
export interface Department { id: number; name: string; code?: string; status?: string; }
export interface Course { id: number; name: string; code?: string; department_id: number; status?: string; }
export interface AcademicYearRef { id: number; name: string; status?: string; start_date?: string; end_date?: string; }
export interface SemesterRef { id: number; name: string; course_id: number; status?: string; }
export interface SectionRef { id: number; name: string; course_id?: number; academic_year_id?: number; semester_id?: number; status?: string; }
export interface BatchRef { id: number; name: string; section_id: number; status?: string; }
