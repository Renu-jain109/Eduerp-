export type ResponsibilityType = 'academic' | 'administrative' | 'institutional';
export type StoredStatus = 'active' | 'completed' | 'cancelled';
export type EffectiveStatus = StoredStatus | 'overdue';
export type ScheduleStatus = 'scheduled' | 'completed' | 'cancelled';
export type EventAction = 'assigned' | 'updated' | 'completed' | 'reopened' | 'cancelled' | 'duty_scheduled' | 'duty_updated';

export interface Responsibility {
  id: number;
  code: string;
  faculty_id: number;
  faculty_name: string;
  faculty_code: string;
  title: string;
  responsibility_type: ResponsibilityType;
  department_id: number;
  department_name: string;
  academic_year_id: number;
  academic_year_name: string;
  start_date: string;
  end_date: string;
  hours_per_week: number | null;
  description: string | null;
  status: StoredStatus;
  effective_status: EffectiveStatus;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResponsibilityInput {
  faculty_id: number;
  title: string;
  responsibility_type: ResponsibilityType;
  department_id: number | null;
  academic_year_id: number;
  start_date: string;
  end_date: string;
  hours_per_week: number | null;
  description: string | null;
}

export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface Paged<T> { success: boolean; data: T[]; pagination: Pagination; }
export interface ResponsibilitySummary { total: number; active: number; completed: number; overdue: number; }

export interface ResponsibilityOptions {
  departments: { id: number; name: string }[];
  academic_years: { id: number; name: string; is_current: boolean }[];
  faculty: { id: number; name: string; faculty_code: string; department_id: number }[];
  types: ResponsibilityType[];
}

export interface WorkloadRow {
  faculty_id: number;
  faculty_name: string;
  faculty_code: string;
  department_name: string;
  total: number;
  active: number;
  overdue: number;
  completed: number;
  active_hours: number;
}

export interface DutySchedule {
  id: number;
  responsibility_id: number;
  responsibility_title: string;
  responsibility_code: string;
  faculty_id: number;
  faculty_name: string;
  faculty_code: string;
  duty_date: string;
  start_time: string;
  end_time: string;
  location: string | null;
  notes: string | null;
  status: ScheduleStatus;
}

export interface DutyInput {
  responsibility_id: number;
  duty_date: string;
  start_time: string;
  end_time: string;
  location: string | null;
  notes: string | null;
}

export interface ResponsibilityEvent {
  id: number;
  responsibility_id: number | null;
  code: string | null;
  faculty_id: number;
  faculty_name: string;
  title: string;
  action: EventAction;
  description: string;
  performer_name: string | null;
  created_at: string;
}
