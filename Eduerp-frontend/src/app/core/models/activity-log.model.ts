export interface ActivityEntry { id: number; performed_by: number; performer_name: string; module: string; action: string; entity_id: number | null; entity_label: string | null; description: string; created_at: string; }
export interface ActivityLogQuery { search?: string; module?: string; action?: string; date_from?: string; date_to?: string; page?: number; limit?: number; sortBy?: string; sortOrder?: 'asc' | 'desc'; }
export interface ActivityLogPage { success: boolean; data: ActivityEntry[]; pagination: { page: number; limit: number; total: number; totalPages: number }; }
