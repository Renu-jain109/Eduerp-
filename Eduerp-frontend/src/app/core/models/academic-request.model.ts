export type RequestStatus = 'pending' | 'under_review' | 'approved' | 'rejected' | 'cancelled';
export type RequestPriority = 'low' | 'normal' | 'high';
export type RequestAction = 'submitted' | 'under_review' | 'approved' | 'rejected' | 'cancelled';

export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface PageResult<T> { success: boolean; data: T[]; pagination: Pagination; }

export interface AcademicRequestRow {
  id: number;
  request_number: string;
  subject: string;
  description: string | null;
  priority: RequestPriority;
  status: RequestStatus;
  submitted_at: string;
  decided_at: string | null;
  decision_note: string | null;
  decided_by_name: string | null;
  type_id: number;
  type_name: string;
  type_icon: string;
  sla_days: number | null;
  is_overdue: boolean;
  student_id: number;
  enrollment_id: string;
  student_name: string;
  student_email: string | null;
  course_name: string;
  department_id: number;
  department_name: string;
}

export interface RequestEvent {
  id: number;
  action: RequestAction;
  from_status: string | null;
  to_status: string;
  note: string | null;
  performer_name: string;
  created_at: string;
}

export interface RequestDetail extends AcademicRequestRow { events: RequestEvent[]; }

export interface AuditRow extends RequestEvent {
  request_id: number;
  request_number: string;
  student_name: string;
  enrollment_id: string;
  type_name: string;
}

export interface RequestType {
  id: number;
  name: string;
  description: string | null;
  icon: string;
  default_priority: RequestPriority;
  sla_days: number | null;
  status: 'active' | 'inactive';
  request_count: number;
  open_count: number;
}

export interface TypeOption { id: number; name: string; icon: string; default_priority: RequestPriority; sla_days: number | null; status: 'active' | 'inactive'; }

export interface RequestOptions {
  types: TypeOption[];
  departments: { id: number; name: string }[];
  priorities: RequestPriority[];
  icons: string[];
}

export interface RequestSummary {
  total: number;
  pending: number;
  under_review: number;
  approved: number;
  rejected: number;
  cancelled: number;
  overdue: number;
}

export interface StudentChoice {
  id: number;
  enrollment_id: string;
  full_name: string;
  email: string | null;
  course_name: string;
  department_name: string;
}

export interface RequestReport {
  range: { from: string | null; to: string | null };
  totals: Record<RequestStatus, number>;
  total: number;
  by_type: { id: number; name: string; total: number; approved: number; rejected: number; open: number }[];
  by_department: { id: number; name: string; total: number; open: number }[];
  monthly: { month: string; total: number }[];
  avg_decision_hours: number | null;
  overdue_open: number;
}

export interface RequestQuery {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  priority?: string;
  type_id?: string | number;
  department_id?: string | number;
  queue?: string;
  action?: string;
  from?: string;
  to?: string;
}

export interface CreateRequestInput {
  student_id: number;
  type_id: number;
  subject: string;
  description?: string;
  priority?: RequestPriority;
}

export interface TypeInput {
  name: string;
  description: string | null;
  icon: string;
  default_priority: RequestPriority;
  sla_days: number | null;
  status: 'active' | 'inactive';
}
