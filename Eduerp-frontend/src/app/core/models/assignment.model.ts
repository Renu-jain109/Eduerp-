export type AssignmentStatus = 'draft' | 'scheduled' | 'active' | 'overdue' | 'closed';
export type StoredStatus = 'draft' | 'published' | 'closed';
export type ReviewStatus = 'none' | 'pending' | 'reviewed';
export type SubmissionStatus = 'submitted' | 'reviewed';

export interface Assignment {
  id: number;
  code: string;
  title: string;
  description: string | null;
  subject_id: number;
  subject_name: string;
  subject_code: string;
  department_id: number;
  course_id: number | null;
  course_name: string | null;
  semester_number: number | null;
  academic_year_id: number | null;
  academic_year_name: string | null;
  faculty_id: number | null;
  faculty_name: string | null;
  due_at: string;
  publish_at: string | null;
  max_marks: number;
  status: StoredStatus;
  effective_status: AssignmentStatus;
  review_status: ReviewStatus;
  submissions: number;
  pending_reviews: number;
  expected: number;
  created_at: string;
  updated_at: string;
}

export interface AssignmentInput {
  title: string;
  subject_id: number;
  due_at: string;
  course_id: number | null;
  semester_number: number | null;
  academic_year_id: number | null;
  faculty_id: number | null;
  publish_at: string | null;
  max_marks: number;
  description: string | null;
  action?: 'draft' | 'publish';
}

export interface AssignmentOptions {
  departments: { id: number; name: string }[];
  programs: { id: number; name: string; department_id: number; total_semesters: number }[];
  subjects: { id: number; code: string; name: string; department_id: number }[];
  faculty: { id: number; name: string; faculty_code: string; department_id: number }[];
  academic_years: { id: number; name: string; is_current: boolean }[];
  max_semesters: number;
}

export interface AssignmentSummary { total: number; active: number; pending_review: number; overdue: number; draft: number; }
export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface Paged<T> { success: boolean; data: T[]; pagination: Pagination; }

export interface Submission {
  id: number;
  assignment_id: number;
  assignment_code: string;
  assignment_title: string;
  max_marks: number;
  subject_name: string;
  student_id: number;
  student_code: string;
  student_name: string;
  submitted_at: string;
  is_late: boolean;
  remarks: string | null;
  status: SubmissionStatus;
  marks: number | null;
  feedback: string | null;
  reviewed_at: string | null;
  reviewed_by_name: string | null;
}

export interface EligibleStudent { id: number; code: string; name: string; }

export interface AssignmentReports {
  submissions: number; reviewed: number; late: number; avg_score: number;
  by_status: { status: AssignmentStatus; total: number }[];
  by_subject: { id: number; subject_name: string; assignments: number; submissions: number; reviewed: number; avg_score: number }[];
  upcoming: Assignment[];
}

export interface AuditEvent {
  id: number; assignment_id: number | null; assignment_code: string; assignment_title: string; action: string;
  detail: string | null; actor_name: string | null; created_at: string;
}
