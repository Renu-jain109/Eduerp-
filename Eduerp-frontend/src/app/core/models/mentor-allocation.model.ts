export type AllocationStatus = 'pending' | 'active' | 'ended';
export type AllocationAction = 'allocated' | 'reassigned' | 'activated' | 'ended';

export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface PageResult<T> { success: boolean; data: T[]; pagination: Pagination; }

export interface MentorAllocationRow {
  id: number;
  status: AllocationStatus;
  allocated_on: string;
  ended_on: string | null;
  notes: string | null;
  student_id: number;
  enrollment_id: string;
  student_name: string;
  student_email: string | null;
  faculty_id: number;
  faculty_code: string;
  faculty_name: string;
  course_id: number;
  course_name: string;
  department_id: number;
  department_name: string;
  semester_name: string;
  academic_year_id: number;
  academic_year_name: string;
}

export interface AllocationEvent {
  id: number;
  action: AllocationAction;
  note: string | null;
  performer_name: string;
  created_at: string;
  faculty_name: string;
  faculty_code: string;
  previous_faculty_name: string | null;
  previous_faculty_code: string | null;
}

export interface AllocationDetail extends MentorAllocationRow { events: AllocationEvent[]; }

export interface HistoryRow extends AllocationEvent {
  allocation_id: number;
  student_name: string;
  enrollment_id: string;
}

export interface MentorRow {
  id: number;
  faculty_code: string;
  full_name: string;
  email: string | null;
  department_id: number;
  department_name: string;
  designation: string | null;
  active_mentees: number;
  pending_mentees: number;
}

export interface AvailableStudent {
  id: number;
  enrollment_id: string;
  full_name: string;
  email: string | null;
  course_name: string;
  semester_name: string;
  department_name: string;
}

export interface AllocationOptions {
  departments: { id: number; name: string }[];
  courses: { id: number; name: string; department_id: number }[];
  academic_years: { id: number; name: string; is_current: boolean }[];
  mentors: MentorRow[];
  /** Limit on open mentees per mentor, or null when the server sets none. */
  max_mentees: number | null;
}

export interface AllocationSummary {
  active: number;
  pending: number;
  ended: number;
  mentors_in_use: number;
  unallocated_students: number;
  eligible_mentors: number;
}

export interface AllocationQuery {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  department_id?: string | number;
  course_id?: string | number;
  academic_year_id?: string | number;
  faculty_id?: string | number;
  action?: string;
}

export interface CreateAllocationInput {
  faculty_id: number;
  student_ids: number[];
  status: 'active' | 'pending';
  notes?: string;
}
