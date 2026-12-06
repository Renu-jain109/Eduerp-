export type NoticeStatus = 'draft' | 'published' | 'archived';
export type NoticeAudience = 'all' | 'students' | 'faculty' | 'parents';
export type NoticePriority = 'normal' | 'important' | 'urgent';

export interface Notice { id: number; title: string; description: string; audience: NoticeAudience; priority: NoticePriority; publish_date: string; status: NoticeStatus; created_by: number; creator_name: string; created_at: string; updated_at: string; }
export interface NoticeInput { title: string; description: string; audience?: NoticeAudience; priority?: NoticePriority; publish_date: string; status?: NoticeStatus; }
export interface NoticeQuery { search?: string; status?: NoticeStatus; audience?: NoticeAudience; priority?: NoticePriority; page?: number; limit?: number; sortBy?: string; sortOrder?: 'asc' | 'desc'; }
export interface NoticePage { success: boolean; data: Notice[]; pagination: { page: number; limit: number; total: number; totalPages: number }; }
export interface NoticeResult { success: boolean; message: string; data: Notice; }
