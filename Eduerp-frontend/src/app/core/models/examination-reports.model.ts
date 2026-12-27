export type ExamType = 'mid_semester' | 'end_semester' | 'practical' | 'supplementary';
export type ReportType = 'overview' | 'subject' | 'program' | 'performers';
export type ReportFormat = 'csv' | 'pdf';

export interface ReportOptions {
  academic_years: { id: number; name: string; is_current: boolean }[];
  departments: { id: number; name: string }[];
  programs: { id: number; name: string; department_id: number }[];
  semesters: number[];
  examinations: { id: number; title: string; code: string; exam_type: ExamType; type_label: string; academic_year_id: number; course_id: number; semester_id: number; semester_number?: number; status: string }[];
  attention_below: number;
}

export interface Metric { value: number | null; previous: number | null; change: number | null; }
export interface Overview {
  cards: { total_exams: Metric; reports_generated: Metric; attention: Metric; pass_rate: Metric };
  findings: {
    pass_rate: number | null; pass_rate_previous: number | null;
    best: { name: string; code: string; pass_rate: number; avg_score: number | null } | null;
    attention_count: number; attention_examples: { name: string; pass_rate: number }[];
    toppers: number; topper_threshold: number; subjects_considered: number;
  };
  attention_below: number;
}

export interface ChartPoint { name?: string; code?: string; label?: string; pass_rate: number; avg_score: number; appeared: number; }
export interface Charts { subjects: ChartPoint[]; trend: ChartPoint[]; }

export interface SubjectRow {
  schedule_id: number;
  course_subject_id: number;
  code: string;
  name: string;
  examination_id: number;
  exam_title: string;
  exam_type: ExamType;
  exam_label: string;
  exam_status: string;
  course_id: number;
  course_name: string;
  appeared: number;
  passed: number;
  failed: number;
  absent: number;
  supplementary: number;
  avg_score: number | null;
  highest: number | null;
  lowest: number | null;
  pass_rate: number | null;
  trend?: number[];
  bands?: number[];
}

export interface ProgramRow { course_id: number; name: string; department_name: string; exams: number; subjects: number; students: number; appeared: number; passed: number; failed: number; avg_score: number | null; pass_rate: number | null; }
export interface PerformerRow { rank: number; student_id: number; student_name: string; enrollment_id: string; course_name: string; subjects: number; avg_score: number; lowest: number; highest: number; failed: number; group?: string; }
export interface ReportRun { id: number; report_type: ReportType; format: ReportFormat; label: string; row_count: number; generated_by_name: string | null; created_at: string; }
export interface GeneratedReport { run: { id: number; report_type: ReportType; format: ReportFormat; label: string; row_count: number }; rows: Record<string, unknown>[]; }

export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface Paged<T> { success: boolean; data: T[]; pagination: Pagination; }
export interface Wrapped<T> { success: boolean; data: T; }
export interface ReportFilters { academic_year_id?: number | null; examination_id?: number | null; department_id?: number | null; course_id?: number | null; semester_number?: number | null; publication?: string | null; }
