export type MaterialType = 'notes' | 'presentation' | 'question_bank' | 'syllabus' | 'assignment' | 'reference' | 'other';
export type MaterialStatus = 'pending' | 'published' | 'rejected' | 'archived';

export interface StudyMaterial {
  id: number;
  title: string;
  description: string | null;
  material_type: MaterialType;
  subject_id: number;
  subject_name: string;
  subject_code: string;
  department_id: number;
  department_name: string;
  course_id: number | null;
  course_name: string | null;
  semester_number: number | null;
  academic_year_id: number | null;
  academic_year_name: string | null;
  status: MaterialStatus;
  review_note: string | null;
  reviewed_at: string | null;
  published_at: string | null;
  uploaded_by: number | null;
  uploader_name: string;
  uploader_role: string | null;
  original_filename: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  has_file: boolean;
  views: number;
  downloads: number;
  created_at: string;
  updated_at: string;
}

export interface MaterialInput {
  title: string;
  subject_id: number;
  material_type: MaterialType;
  course_id: number | null;
  semester_number: number | null;
  academic_year_id: number | null;
  description: string | null;
  status?: 'pending' | 'published';
}

export interface MaterialOptions {
  departments: { id: number; name: string }[];
  programs: { id: number; name: string; department_id: number; total_semesters: number }[];
  subjects: { id: number; code: string; name: string; department_id: number }[];
  academic_years: { id: number; name: string; is_current: boolean }[];
  types: MaterialType[];
  statuses: MaterialStatus[];
  max_semesters: number;
  max_bytes: number;
  allowed_extensions: string[];
}

export interface MaterialSummary { total: number; published: number; pending: number; archived: number; }
export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface Paged<T> { success: boolean; data: T[]; pagination: Pagination; }

export interface FacultyUploadRow {
  user_id: number; name: string; faculty_code: string | null; uploads: number; published: number; pending: number; rejected: number; last_upload: string;
}

export interface MaterialAnalytics {
  views: number; downloads: number; readers: number;
  daily: { day: string; views: number; downloads: number }[];
  top: { id: number; title: string; subject_name: string; views: number; downloads: number }[];
  by_type: { material_type: MaterialType; total: number }[];
}
