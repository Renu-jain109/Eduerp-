export type ActivityCategory = 'data_change' | 'security' | 'authentication';
export type ActivityStatus = 'success' | 'failed';
export interface ActivityEntry {
  id: number;
  performed_by: number | null;
  performer_name: string;
  module: string;
  action: string;
  entity_id: number | null;
  entity_label: string | null;
  description: string;
  created_at: string;
  role?: string | null;
  role_source?: 'recorded' | 'current' | null;
  category?: ActivityCategory;
  status?: ActivityStatus | null;
  ip_address?: string | null;
  device_info?: string | null;
  previous_values?: Record<string, string> | null;
  updated_values?: Record<string, string> | null;
}
export interface ActivityLogQuery {
  search?: string;
  module?: string;
  action?: string;
  role?: string;
  status?: string;
  category?: ActivityCategory;
  date_from?: string;
  date_to?: string;
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}
export interface ActivityLogFilters {
  modules: string[];
  actions: string[];
  roles: string[];
  statuses: (ActivityStatus | 'unknown')[];
  outcome_tracking: boolean;
}
export interface ActivityLogSummary { total: number; today: number; performers: number; failed: number | null; }
export interface ActivityLogPage { success: boolean; data: ActivityEntry[]; pagination: { page: number; limit: number; total: number; totalPages: number }; }
