export type MentoringCategory = 'academic' | 'attendance' | 'personal' | 'career' | 'financial' | 'other';
export type StoredCaseStatus = 'active' | 'resolved' | 'closed';
export type CaseStatus = StoredCaseStatus | 'follow_up_due';
export type SessionMode = 'in_person' | 'online' | 'phone';
export type SessionStatus = 'scheduled' | 'completed' | 'cancelled';
export type PlanStatus = 'open' | 'done' | 'cancelled';
export type MentoringAction = 'case_opened' | 'case_updated' | 'resolved' | 'reopened' | 'closed' | 'session_logged' | 'session_updated' | 'plan_added' | 'plan_updated';

export interface MentoringCase {
  id: number;
  code: string;
  student_id: number;
  enrollment_id: string;
  student_name: string;
  course_id: number;
  course_name: string;
  department_id: number;
  department_name: string;
  semester_name: string;
  mentor_id: number;
  faculty_code: string;
  mentor_name: string;
  academic_year_id: number;
  academic_year_name: string;
  category: MentoringCategory;
  title: string;
  description: string | null;
  status: StoredCaseStatus;
  effective_status: CaseStatus;
  opened_on: string;
  next_follow_up: string | null;
  resolved_on: string | null;
  resolution_note: string | null;
  session_count: number;
  open_plans: number;
}

export interface MentoringSession {
  id: number;
  case_id: number;
  case_code?: string;
  case_title?: string;
  student_name?: string;
  enrollment_id?: string;
  mentor_name?: string;
  faculty_code?: string;
  session_date: string;
  session_time: string | null;
  mode: SessionMode;
  duration_minutes: number | null;
  summary: string | null;
  status: SessionStatus;
}

export interface MentoringPlan {
  id: number;
  case_id: number;
  case_code?: string;
  student_name?: string;
  enrollment_id?: string;
  mentor_name?: string;
  title: string;
  details: string | null;
  due_date: string | null;
  status: PlanStatus;
  completed_at: string | null;
  overdue: boolean;
}

export interface MentoringCaseDetail extends MentoringCase { sessions: MentoringSession[]; plans: MentoringPlan[]; }

export interface MentoringEvent {
  id: number;
  case_id: number | null;
  case_code: string | null;
  title: string;
  action: MentoringAction;
  description: string;
  performer_name: string | null;
  created_at: string;
  student_name: string;
  enrollment_id: string;
}

export interface CaseInput {
  student_id: number;
  mentor_id: number;
  academic_year_id: number | null;
  category: MentoringCategory;
  title: string;
  description: string | null;
  next_follow_up: string | null;
}

export interface SessionInput {
  case_id: number;
  session_date: string;
  session_time: string | null;
  mode: SessionMode;
  duration_minutes: number | null;
  summary: string | null;
  status: SessionStatus;
  next_follow_up?: string | null;
}

export interface PlanInput { case_id: number; title: string; details: string | null; due_date: string | null; }

export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface Paged<T> { success: boolean; data: T[]; pagination: Pagination; }
export interface MentoringSummary { total: number; active_mentors: number; follow_ups_due: number; resolved: number; }

export interface MentoringOptions {
  departments: { id: number; name: string }[];
  programs: { id: number; name: string; department_id: number }[];
  academic_years: { id: number; name: string; is_current: boolean }[];
  mentors: { id: number; name: string; faculty_code: string; department_id: number }[];
  categories: MentoringCategory[];
}

export interface StudentChoice {
  id: number;
  enrollment_id: string;
  name: string;
  course_name: string;
  semester_name: string;
  department_id: number;
  academic_year_id: number;
  allocated_mentor_id: number | null;
}

export interface MentoringReports {
  statuses: { active: number; follow_up_due: number; resolved: number; closed: number };
  by_department: { name: string; total: number; active: number; resolved: number }[];
  by_category: { category: MentoringCategory; total: number }[];
  mentor_load: { mentor_id: number; name: string; faculty_code: string; total: number; active: number }[];
  sessions: { total: number; completed: number; scheduled: number; cancelled: number; last_30_days: number };
  plans: { open: number; done: number; overdue: number };
}
