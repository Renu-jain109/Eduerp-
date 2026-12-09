export interface StudentOperationPage<T> {
  success: boolean;
  data: T[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export type AdmissionRequestStatus = 'pending_review' | 'under_verification' | 'documents_verified' | 'approved' | 'rejected';
export interface AdmissionRequest {
  id: number;
  application_number: string;
  full_name: string;
  email: string | null;
  course_name: string;
  course_id: number;
  academic_year_id: number;
  semester_id: number;
  entry_type: string | null;
  academic_year: string;
  status: AdmissionRequestStatus;
  submitted_at: string;
  rejection_reason: string | null;
  student_number: string | null;
  applicant_details?: {
    mobile: string | null;
    date_of_birth: string | null;
    gender: string | null;
    current_address: string | null;
    permanent_address: string | null;
    guardian_name: string | null;
    guardian_relationship: string | null;
    guardian_mobile: string | null;
    guardian_email: string | null;
    previous_qualification: string | null;
    previous_institution: string | null;
  } | null;
}
export interface AdmissionRequestPage extends StudentOperationPage<AdmissionRequest> {
  statusCounts: Record<AdmissionRequestStatus, number>;
}

export interface StudentImportValidation {
  row: number;
  name: string;
  email: string;
  placement: string;
  issue: string | null;
  valid: boolean;
}
export interface StudentImportResult {
  row: number;
  status: 'imported' | 'failed';
  issue?: string;
  student_number?: string;
}
export interface StudentImportBatch {
  id: number;
  file_name: string;
  total_rows: number;
  imported_rows: number;
  failed_rows: number;
  created_at?: string;
  imported_by_name?: string;
  row_results: StudentImportResult[];
}

export type StudentReportType = 'program_enrollment' | 'academic_year_comparison';
export interface StudentReportFilters { academic_year_id?: number | null; course_id?: number | null }
export interface ProgramEnrollmentRow { course_id: number; program: string; enrolled: number }
export interface AcademicYearComparisonRow { academic_year_id: number; academic_year: string; admissions: number; enrolled: number }
export interface StudentReport<T, K extends StudentReportType = StudentReportType> {
  type: K;
  id?: number;
  filters: StudentReportFilters;
  rows: T[];
}
export type RecentStudentReport = (
  StudentReport<ProgramEnrollmentRow, 'program_enrollment'> |
  StudentReport<AcademicYearComparisonRow, 'academic_year_comparison'>
) & { id: number; created_at: string; generated_by_name: string };
