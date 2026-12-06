export interface SectionInput {
  name: string;
  section_code: string;
  coordinator_faculty_id?: number | null;
  max_capacity?: number | null;
  course_id: number;
  academic_year_id: number;
  semester_id: number;
  status?: 'active' | 'inactive';
}

export interface CohortDirectoryFields {
  course_name?: string;
  academic_year_name?: string;
  semester_name?: string;
  enrolled_students?: number;
  can_add_batch?: boolean | 0 | 1;
}

export interface CohortScope {
  course_id?: number;
  academic_year_id?: number;
  semester_id?: number;
}

export interface CohortSummary {
  total: number;
  active: number;
  inactive: number;
  linked: number;
}

export interface Section extends Omit<SectionInput, 'section_code'>, CohortDirectoryFields {
  id: number;
  section_code?: string | null;
  coordinator_name?: string | null;
  linked_batches?: number;
  created_at: string;
  updated_at: string;
}

export interface SectionCoordinator {
  id: number;
  full_name: string;
  faculty_code: string;
}

export interface SectionQuery extends CohortScope {
  search?: string;
  status?: 'active' | 'inactive';
  page?: number;
  limit?: number;
  sortBy?: 'name' | 'created_at' | 'updated_at';
  sortOrder?: 'asc' | 'desc';
}

export interface SectionPage {
  success: boolean;
  data: Section[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export interface SectionResult {
  success: boolean;
  message: string;
  data: Section;
}
