export type PaymentStatus = 'paid' | 'partial' | 'unpaid' | 'overdue';
export type Granularity = 'monthly' | 'quarterly' | 'yearly';
export type Dataset = 'departments' | 'dues' | 'refunds';

export interface ReportOptions {
  academic_years: { id: number; name: string; is_current: boolean; start_date: string; end_date: string }[];
  categories: { id: number; name: string }[];
  departments: { id: number; name: string; code: string }[];
  programs: { id: number; name: string; code: string; department_id: number }[];
  payment_statuses: PaymentStatus[];
}

export interface Totals {
  billed: number; collected: number; outstanding: number; refunds: number; refund_count: number; students: number; dues: number; rate: number;
}
export interface Summary {
  current: Totals;
  previous: Totals | null;
  deltas: { collected: number | null; outstanding: number | null; refunds: number | null; rate_points: number } | null;
  previous_range: { date_from: string; date_to: string } | null;
}

export interface TrendPoint { bucket: string; label: string; billed: number; collected: number; outstanding: number; rate: number; }

export interface DepartmentRow {
  department_id: number; department_name: string; department_code: string; course_id: number; program_name: string; program_code: string;
  students: number; billed: number; collected: number; outstanding: number; refunds: number; rate: number; trail: number[];
}

export interface DueRow {
  id: number; title: string; enrollment_id: string; student_name: string; department_name: string; program_code: string;
  amount: number; amount_paid: number; outstanding: number; due_date: string; days_overdue: number; state: PaymentStatus;
}
export interface Aging { total_amount: number; not_yet_due: number; d1_30: number; d31_90: number; over_90: number; }

export interface RefundRow {
  id: number; receipt_no: string | null; kind: 'refunded' | 'reversed'; amount: number; mode: string; reason: string | null; paid_at: string;
  processed_at: string | null; enrollment_id: string; student_name: string; department_name: string; program_code: string; due_title: string;
}
export interface RefundTotals { refunded: number; refunded_count: number; reversed: number; reversed_count: number; }

export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface Paged<T> { success: boolean; data: T[]; pagination: Pagination; }