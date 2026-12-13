export type Band = 'excellent' | 'good' | 'low' | 'none';
export type Granularity = 'daily' | 'weekly' | 'monthly';
export type ExportType = 'departments' | 'programs' | 'defaulters' | 'monthly';

export interface DateRange { from: string; to: string; }

export interface AnalyticsOptions {
  departments: { id: number; code: string; name: string }[];
  courses: { id: number; code: string; name: string; department_id: number }[];
  semesters: { id: number; name: string; course_id: number; semester_number: number }[];
  default_range: DateRange;
  minimum_percentage: number;
  granularities: Granularity[];
  statuses: { value: string; label: string }[];
}

export interface Overview {
  range: DateRange;
  previous_range: DateRange;
  minimum_percentage: number;
  has_data: boolean;
  overall: { percentage: number | null; previous: number | null; change_points: number | null; sessions: number; records: number };
  below_minimum: { count: number; previous: number; change_percent: number | null };
  late_checkins: { count: number; previous: number; change_percent: number | null };
  monthly_reports: { count: number };
}

export interface TrendPoint { label: string; percentage: number | null; sessions: number; records: number; }
export interface Trend { granularity: Granularity; range: DateRange; previous_range: DateRange; current: TrendPoint[]; previous: TrendPoint[]; }

export interface BreakdownRow {
  id: number;
  code: string;
  name: string;
  parent: string | null;
  programs: string[];
  enrolled: number;
  sessions: number;
  records: number;
  present_avg: number | null;
  attendance_pct: number | null;
  band: Band;
  below_minimum: number;
  late_checkins: number;
  trend: (number | null)[];
  trend_months: string[];
  trend_direction: 'up' | 'down' | 'flat' | null;
}

export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface PagedList<T> { success: boolean; range?: DateRange; data: T[]; pagination: Pagination; minimum_percentage?: number; }

export interface Detail { range: DateRange; row: BreakdownRow; child_label: string; children: BreakdownRow[]; trend: TrendPoint[]; }

export interface Defaulter {
  student_id: number;
  enrollment_id: string;
  full_name: string;
  program: string | null;
  department: string | null;
  semester: string | null;
  section: string | null;
  classes: number;
  attended: number;
  attendance_pct: number | null;
  classes_needed: number;
}

export interface MonthlyRow { month: string; sessions: number; records: number; attendance_pct: number | null; below_minimum: number; late_checkins: number; }
