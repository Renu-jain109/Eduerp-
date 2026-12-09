export interface StudentInput {
  full_name: string;
  email?: string | null;
  mobile?: string | null;
  date_of_birth?: string | null;
  gender?: string | null;
  guardian_name?: string | null;
  guardian_email?: string | null;
  guardian_relationship?: string | null;
  guardian_mobile?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_mobile?: string | null;
  current_address?: string | null;
  permanent_address?: string | null;
  department_id: number;
  course_id: number;
  academic_year_id: number;
  semester_id: number;
  section_id?: number | null;
  batch_id?: number | null;
  admission_date: string;
  enrollment_status?: 'enrolled' | 'graduated' | 'withdrawn' | 'suspended';
  curriculum_id?: number;
  parent_id?: number;
  parent_relationship_verified?: boolean;
  document_draft_id?: string;
  entry_type?: string;
}
export interface Student extends StudentInput {
  id: number;
  student_id: string;
  enrollment_number?: string | null;
  personal_details_available?: boolean;
  guardian_email_available?: boolean;
  identity_id: number;
  department_name: string;
  course_name: string;
  academic_year_name: string;
  semester_name: string;
  section_name?: string | null;
  batch_name?: string | null;
  status: 'active' | 'inactive';
  has_account: boolean;
  account_status?: StudentAccountStatus;
  has_verified_parent?: boolean;
  linked_parents?: { id: number; full_name: string; verified_at: string }[];
  created_at: string;
  updated_at: string;
}
export interface AdmissionOptions {
  personal_details_available: boolean;
  guardian_email_available?: boolean;
  curricula: { id: number; title: string; version_number: number; academic_year: string }[];
}
export interface StudentQuery {
  search?: string;
  department_id?: number;
  course_id?: number;
  academic_year_id?: number;
  semester_id?: number;
  section_id?: number;
  batch_id?: number;
  account_status?: StudentAccountStatus;
  enrollment_status?: string;
  status?: 'active' | 'inactive';
  page?: number;
  limit?: number;
  sortBy?: 'name' | 'student_id' | 'admission_date' | 'created_at';
  sortOrder?: 'asc' | 'desc';
}
export type StudentAccountStatus = 'active' | 'pending_activation' | 'suspended' | 'no_account' | 'identity_inactive';
export interface StudentPage { success: boolean; data: Student[]; pagination: { page: number; limit: number; total: number; totalPages: number }; }
export interface StudentResult { success: boolean; message: string; data: Student; }
export interface Department { id: number; name: string; code?: string; status?: string; }
export interface Course { id: number; name: string; code?: string; department_id: number; status?: string; }
export interface AcademicYearRef { id: number; name: string; status?: string; start_date?: string; end_date?: string; }
export interface SemesterRef { id: number; name: string; course_id: number; status?: string; }
export interface SectionRef { id: number; name: string; course_id?: number; academic_year_id?: number; semester_id?: number; status?: string; }
export interface BatchRef { id: number; name: string; section_id: number; status?: string; }
