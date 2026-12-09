export interface AcademicChoice {
  id: number;
  name: string;
  status: string;
  course_id?: number;
  academic_year_id?: number;
  semester_id?: number;
  semester_number?: number;
  total_semesters?: number;
  section_id?: number;
}
export interface AcademicChoices {
  courses: AcademicChoice[];
  years: AcademicChoice[];
  semesters: AcademicChoice[];
  sections: AcademicChoice[];
  batches: AcademicChoice[];
}
export interface AcademicPage<T, S> {
  data: T[];
  summary: S;
  pagination: { page: number; total: number; totalPages: number };
}
export interface AcademicResponse<T> { data: T }
