import { CohortDirectoryFields, CohortScope, SectionQuery } from './section.model';

export interface BatchInput {
  name: string;
  section_id: number;
  status?: 'active' | 'inactive';
  batch_code?: string | null;
  division_type?: 'theory' | 'practical_lab' | 'tutorial' | null;
  coordinator_faculty_id?: number | null;
  max_capacity?: number | null;
}

export interface Batch extends BatchInput, CohortDirectoryFields, CohortScope {
  id: number;
  coordinator_name?: string | null;
  coordinator_code?: string | null;
  section_name?: string;
  created_at: string;
  updated_at: string;
}

export interface BatchQuery extends SectionQuery {
  section_id?: number;
  division_type?: NonNullable<BatchInput['division_type']>;
}

export interface BatchPage {
  success: boolean;
  data: Batch[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export interface BatchResult {
  success: boolean;
  message: string;
  data: Batch;
}
