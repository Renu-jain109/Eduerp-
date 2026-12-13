export type StructureStatus = 'draft' | 'active' | 'archived';
export type RevisionState = 'upcoming' | 'applied' | 'cancelled';
export type StructureEventAction = 'created' | 'updated' | 'activated' | 'archived' | 'restored' | 'revision_scheduled' | 'revision_cancelled';

export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface PageResult<T> { success: boolean; data: T[]; pagination: Pagination; }

export interface FeeStructureRow {
  id: number;
  name: string;
  description: string | null;
  status: StructureStatus;
  category_id: number;
  category_name: string;
  category_icon: string;
  requires_program: boolean;
  allow_multiple_active: boolean;
  course_id: number | null;
  course_name: string | null;
  academic_year_id: number;
  academic_year_name: string;
  /** The amount in force today. */
  amount: number;
  /** The amount the structure started with. */
  base_amount: number;
  effective_from: string;
  not_started: boolean;
  next_revision_on: string | null;
  next_revision_amount: number | null;
  created_at: string;
  updated_at: string;
}

export interface FeeRevision {
  id: number;
  structure_id: number;
  previous_amount: number;
  new_amount: number;
  effective_from: string;
  reason: string;
  status: 'scheduled' | 'cancelled';
  state: RevisionState;
  can_cancel: boolean;
  created_at: string;
  created_by_name: string | null;
}

export interface RevisionRow extends FeeRevision {
  structure_name: string;
  structure_status: StructureStatus;
  category_name: string;
  course_name: string | null;
  academic_year_name: string;
}

export interface StructureEvent {
  id: number;
  action: StructureEventAction;
  note: string | null;
  performer_name: string;
  created_at: string;
}

export interface FeeStructureDetail extends FeeStructureRow {
  revisions: FeeRevision[];
  events: StructureEvent[];
}

export interface FeeCategory {
  id: number;
  name: string;
  description: string | null;
  icon: string;
  requires_program: boolean;
  allow_multiple_active: boolean;
  status: 'active' | 'inactive';
  structure_count: number;
  active_count: number;
}

export interface FeeOptions {
  categories: FeeCategory[];
  courses: { id: number; name: string }[];
  academic_years: { id: number; name: string; is_current: boolean }[];
  icons: string[];
}

export interface FeeSummary { total: number; active: number; draft: number; archived: number; upcoming_revisions: number; }

export interface FeeReport {
  academic_year_id: number | null;
  totals: { total: number; active: number; draft: number; archived: number; average_active: number | null };
  by_category: { id: number; name: string; icon: string; total: number; active: number; active_value: number; lowest: number | null; highest: number | null }[];
  by_program: { id: number | null; name: string; total: number; active: number; active_value: number }[];
  by_year: { id: number; name: string; total: number; active: number; draft: number; archived: number }[];
  upcoming: { id: number; structure_id: number; structure_name: string; previous_amount: number; new_amount: number; effective_from: string; reason: string }[];
}

export interface FeeQuery {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  academic_year_id?: string | number;
  category_id?: string | number;
  course_id?: string | number;
  state?: string;
}

export interface StructureInput {
  name: string;
  category_id: number;
  course_id: number | null;
  academic_year_id: number;
  amount: number | string;
  effective_from: string;
  description: string | null;
  status?: 'draft' | 'active';
}

export interface CategoryInput {
  name: string;
  description: string | null;
  icon: string;
  requires_program: boolean;
  allow_multiple_active: boolean;
  status: 'active' | 'inactive';
}

export interface RevisionInput { new_amount: number | string; effective_from: string; reason: string; }
