export type PaymentMode = 'cash' | 'upi' | 'card' | 'bank_transfer' | 'cheque' | 'net_banking';
export type PaymentOutcome = 'paid' | 'partial';
export type PaymentState = PaymentOutcome | 'reversed' | 'refunded' | 'failed';
export type DueState = 'pending' | 'partial' | 'overdue' | 'paid' | 'cancelled';
export type FeeAction = 'payment_received' | 'payment_failed' | 'payment_updated' | 'payment_reversed' | 'payment_refunded' | 'reconciled' | 'unreconciled' | 'due_created' | 'due_updated' | 'due_cancelled';

export interface FeePayment {
  id: number;
  receipt_no: string | null;
  student_id: number;
  enrollment_id: string;
  student_name: string;
  semester_name: string;
  course_id: number;
  course_name: string;
  amount: number;
  mode: PaymentMode;
  reference_no: string | null;
  paid_at: string;
  outcome: PaymentOutcome | null;
  status: 'received' | 'reversed' | 'refunded' | 'failed';
  effective_status: PaymentState;
  note: string | null;
  reversal_reason: string | null;
  reversed_at: string | null;
  reconciled: boolean;
  reconciled_at: string | null;
  due_id: number;
  due_title: string;
  due_amount: number;
  due_paid: number;
  academic_year_id: number;
  academic_year_name: string;
}

export interface FeePaymentDetail extends FeePayment {
  due_balance: number;
  history: { id: number; receipt_no: string | null; amount: number; mode: PaymentMode; status: 'received' | 'reversed' | 'refunded' | 'failed'; paid_at: string }[];
}

export interface FeeDue {
  id: number;
  student_id: number;
  enrollment_id: string;
  student_name: string;
  semester_name: string;
  course_id: number;
  course_name: string;
  academic_year_id: number;
  academic_year_name: string;
  title: string;
  amount: number;
  amount_paid: number;
  balance: number;
  due_date: string;
  note: string | null;
  status: 'open' | 'cancelled';
  state: DueState;
  days_overdue: number;
}

export interface FeeEvent {
  id: number;
  action: FeeAction;
  amount: number | null;
  description: string;
  performer_name: string | null;
  created_at: string;
  receipt_no: string | null;
  student_name: string;
  enrollment_id: string;
}

export interface FeeSummary { total_collected: number; pending_dues: number; transactions_today: number; overdue_accounts: number; }

export interface FeeOptions {
  programs: { id: number; name: string; department_id: number }[];
  academic_years: { id: number; name: string; is_current: boolean }[];
  modes: PaymentMode[];
}

export interface StudentChoice { id: number; enrollment_id: string; name: string; course_name: string; semester_name: string; academic_year_id: number; outstanding: number; }

export interface ModeTotals { mode: PaymentMode; payments: number; received: number; reconciled: number; pending: number; unmatched: number; }
export interface ReconciliationSummary { modes: ModeTotals[]; totals: { payments: number; received: number; reconciled: number; pending: number; unmatched: number }; }

export interface PaymentInput { due_id: number; idempotency_key: string; amount: number; mode: PaymentMode; reference_no: string | null; paid_at: string; note: string | null; }
export interface DueInput { student_id: number; academic_year_id: number | null; title: string; amount: number; due_date: string; note: string | null; }

export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface Paged<T> { success: boolean; data: T[]; pagination: Pagination; }
