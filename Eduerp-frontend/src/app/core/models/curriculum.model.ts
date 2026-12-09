export type CurriculumStatus = 'draft' | 'published' | 'archived';
export interface CurriculumRow {
  id: number;
  course_id: number;
  course_name: string;
  academic_year_id: number;
  academic_year: string;
  title: string;
  version_number: number;
  total_semesters?: number;
  program_semester_count?: number | null;
  updated_at?: string | null;
  published_at?: string | null;
  archived_at?: string | null;
  required_credits: number | string;
  status: CurriculumStatus;
  revision: number;
  terms?: { semester_number: number; semester_name: string; subjects: number }[];
}
export interface CurriculumMapping {
  mapping_id: number;
  semester_id: number;
  semester_name: string;
  semester_number: number | null;
  subject_code: string;
  subject_name: string;
  subject_type: string;
  is_elective: number;
  credits: string;
  mapping_status: string;
  subject_status: string;
  semester_status: string;
}
export interface SyllabusUnit { title: string; hours: number | null; description: string }
export interface CurriculumSubjectInput { mapping_id: number; group_code: string | null; syllabus: SyllabusUnit[] }
export interface CurriculumSubject extends CurriculumSubjectInput {
  semester_id: number;
  semester_name: string;
  subject_code: string;
  subject_name: string;
  subject_type: string;
  classification: 'core' | 'elective';
  credits: string;
}
export interface ElectiveGroup { code: string; title: string; semester_id: number; min_choices: number; max_choices: number }
export interface Prerequisite { mapping_id: number; prerequisite_mapping_id: number }
export interface CurriculumDraft {
  course_id: number; academic_year_id: number; title: string; required_credits: number | null;
  revision?: number; prior_version_id?: number;
  subjects: CurriculumSubjectInput[]; groups: ElectiveGroup[]; prerequisites: Prerequisite[];
}
export interface CurriculumDetail extends CurriculumRow {
  subjects: CurriculumSubject[]; groups: ElectiveGroup[]; prerequisites: Prerequisite[];
  history: Pick<CurriculumRow, 'id' | 'title' | 'version_number' | 'status' | 'academic_year_id' | 'published_at' | 'archived_at'>[];
  distribution: CurriculumValidation['distribution'];
}
export interface CurriculumValidation {
  issues: string[];
  distribution: { semester_id: number; semester_name: string; min: number; max: number }[];
}
export interface CurriculumSummary { total: number; draft: number; published: number; archived: number }
