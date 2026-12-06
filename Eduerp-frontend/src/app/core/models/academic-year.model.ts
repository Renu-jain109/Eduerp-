export interface AcademicYearInput { name: string; start_date: string; end_date: string; is_current?: boolean; status?: 'active' | 'inactive'; }
export interface AcademicYear extends AcademicYearInput { id: number; working_days?: number | null; }
export interface AcademicYearQuery { include_calendar?: boolean; search?: string; status?: 'active' | 'inactive'; is_current?: boolean; page?: number; limit?: number; sortBy?: 'start_date' | 'name' | 'created_at'; sortOrder?: 'asc' | 'desc'; }
export interface AcademicYearPage { success: boolean; data: AcademicYear[]; pagination: { page: number; limit: number; total: number; totalPages: number }; }
export interface AcademicYearResult { success: boolean; message: string; data: AcademicYear; }
