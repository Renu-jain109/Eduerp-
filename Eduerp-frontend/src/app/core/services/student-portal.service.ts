import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';

export interface StudentSubject {
  id: number;
  code: string;
  name: string;
  subject_type: 'theory' | 'practical' | 'theory_practical';
  credits: number;
  course_subject_id: number;
  is_elective: boolean;
  faculty_id?: number | null;
  faculty_name?: string | null;
  allocation_id?: number | null;
  section_id?: number | null;
  batch_id?: number | null;
  section_name?: string | null;
  batch_name?: string | null;
  /** Published curriculum syllabus (units as stored by the administration); null when the live subject list is used. */
  syllabus?: unknown[] | null;
  has_syllabus?: boolean;
}

export interface SubjectTerm { academic_year_id: number; academic_year_name: string | null; semester_id: number; semester_name: string | null; is_current: boolean }

export interface MySubjectsResponse {
  success: boolean;
  data: {
    student_id: string;
    course_id: number;
    semester_id: number;
    section_id: number | null;
    batch_id: number | null;
    academic_year_id: number;
    academic_year_name?: string | null;
    semester_name?: string | null;
    is_current_term?: boolean;
    curriculum_scope?: 'published' | 'live';
    terms?: SubjectTerm[];
    summary?: { subjects: number; credits: number; core: number; elective: number };
    /** Active schedule rows for the student's classes: published ones are visible, drafts are not. */
    timetable?: { published: number; allocations: number };
    subjects: StudentSubject[];
  };
}

export interface SemesterCurriculum {
  id: number;
  name: string;
  semester_number: number | null;
  status?: 'completed' | 'current' | 'upcoming';
  core_subjects: number;
  elective_subjects: number;
  core_credits: number | null;
  elective_credits: number | null;
  start_date?: string;
  end_date?: string;
}

export interface CurriculumSummary {
  total_core_credits: number | null;
  total_elective_credits: number | null;
  total_subjects: number;
}

export interface MyCurriculumResponse {
  success: boolean;
  data: {
    student_id: string;
    course_id: number;
    academic_year_id: number;
    summary: CurriculumSummary;
    semesters: SemesterCurriculum[];
  };
}

export interface AcademicCalendarEvent {
  id: number;
  event_date: string;
  event_title: string;
  event_type: string;
}

export interface AcademicCalendarResponse {
  success: boolean;
  data: {
    academic_year: {
      id: number;
      name: string;
      start_date: string;
      end_date: string;
    };
    semesters: Array<{
      id: number;
      name: string;
      semester_number: number | null;
      start_date: string;
      end_date: string;
    }>;
    /** The student's own semester (from enrollment). Semesters above are limited to the student's program. */
    student_semester_id?: number | null;
    events: AcademicCalendarEvent[];
  };
}

export interface ProgramSubjectItem {
  id: number;
  name: string;
  code: string;
  credits: number;
  subject_type: string;
  is_elective: boolean;
}

export interface ProgramSemesterItem {
  id: number;
  semester_name: string;
  semester_number: number;
  start_date: string | null;
  end_date: string | null;
  subjects: ProgramSubjectItem[];
  total_subjects: number;
  total_credits: number;
  lab_subjects: number;
  project_subjects: number;
  /** Real progression only: 'current', 'completed', 'upcoming' (later than current) or null (not recorded). */
  status?: 'current' | 'completed' | 'upcoming' | null;
  liveTitle?: string | null;
}

export interface MyProgramResponse {
  success: boolean;
  data: {
    program: {
      id: number;
      name: string;
      code: string | null;
      level: string | null;
      duration_years: number | null;
      total_semesters: number;
      description: string | null;
      department_name: string | null;
    };
    enrollment: {
      section: any;
      student_id: string;
      enrollment_status: string;
      academic_year_name: string | null;
      academic_year_start: string | null;
      academic_year_end: string | null;
      current_semester_id: number | null;
      current_semester_name: string | null;
      current_semester_number: number | null;
    };
    summary: {
      total_core_credits: number;
      total_elective_credits: number;
      total_required_credits: number;
      total_subjects: number;
    };
    cgpa: number | null;
    earned_credits: number | null;
    semesters: ProgramSemesterItem[];
    outcomes: Array<{ id?: number; code?: string; title?: string; description: string }>;
    documents: Array<{ id: number | string; title: string; category: string; file_url?: string; file_size?: string; scope?: string; version?: number | string; publishedOn?: string | null }>;
    credits?: { total: number | null; earned: number | null; source?: 'curriculum' | 'program' };
    curriculumVersion?: { title: string; number: number | string; publishedOn?: string | null } | null;
  };
}

export interface ResultSubjectRow {
  subject_code: string;
  subject_name: string;
  credits: number;
  obtained_marks: number | null;
  max_marks: number | null;
  letter_grade: string | null;
  grade_points: number | null;
  result_status: string;
}

export interface ResultSemesterItem {
  id: number;
  semester_name: string;
  semester_number: number;
  published: boolean;
  published_date: string | null;
  sgpa: number | null;
  credits_earned: number | null;
  credits_total: number | null;
  result_status: string;
  subjects: ResultSubjectRow[];
}

export interface MyResultsResponse {
  success: boolean;
  data: {
    student: {
      student_id: string;
      program_name: string | null;
      program_code: string | null;
      current_semester_id: number | null;
      current_semester_name: string | null;
      academic_session: string | null;
    };
    summary: {
      cgpa: number | null;
      latest_sgpa: number | null;
      earned_credits: number | null;
      total_required_credits: number;
      completed_semesters: number | null;
      total_semesters: number;
      academic_standing: string | null;
    };
    semesters: ResultSemesterItem[];
    sgpa_trend: Array<{ semester_label: string; sgpa: number }>;
    transcript_available: boolean;
    notices: Array<{ title: string; message: string; type: string; date?: string }>;
  };
}

export interface ProgramSubject {
  id: number;
  code: string;
  name: string;
  credits: number;
  type: 'theory' | 'practical' | 'theory_practical';
  classification: 'core' | 'elective';
}

export interface ProgramSemester {
  id: number;
  title: string;
  number: number | null;
  startDate: string | null;
  endDate: string | null;
  status: 'current' | 'completed' | null;
  completedAt: string | null;
  subjects: ProgramSubject[];
}

export interface StudentProgram {
  program: {
    code: string;
    title: string;
    type: 'bachelor' | 'master' | 'phd';
    durationYears: number;
    totalSemesters: number;
    department: string;
    status: 'enrolled' | 'graduated';
    description: string | null;
  };
  enrollment: {
    number: string;
    enrollmentDate: string;
    academicYear: string;
    section: string | null;
    batch: string | null;
  };
  credits: {
    total: number | null;
    earned: number | null;
    remaining: number | null;
    cgpa: number | null;
  };
  progress: { percentage: number | null };
  currentSemester: ProgramSemester | null;
  semesters: ProgramSemester[];
  curriculumVersion: { title: string; number: number } | null;
  outcomes: string[];
  documents: { id: 'curriculum'; title: string }[];
}

@Injectable({ providedIn: 'root' })
export class StudentPortalService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/student-portal`;
  private readonly programUrl = `${this.url}/my-program`;
  readonly curriculumUrl = `${this.programUrl}/curriculum`;

  /**
   * Get authenticated student's enrolled subjects for current semester
   */
  getMySubjects(term?: { academic_year_id?: number | null; semester_id?: number | null }) {
    let params = new HttpParams();
    if (term?.academic_year_id) params = params.set('academic_year_id', term.academic_year_id);
    if (term?.semester_id) params = params.set('semester_id', term.semester_id);
    return this.http.get<MySubjectsResponse>(`${this.url}/my-subjects`, { withCredentials: true, params });
  }

  /**
   * Get authenticated student's curriculum roadmap with semester-wise subjects
   */
  getMyCurriculum() {
    return this.http.get<MyCurriculumResponse>(`${this.url}/my-curriculum`, { withCredentials: true });
  }

  /**
   * Get complete My Program details for the authenticated student
   */
  /** The published curriculum as a file, fetched with the student's session. */
  downloadMyCurriculum() {
    return this.http.get(this.curriculumUrl, { withCredentials: true, responseType: 'blob', observe: 'response' });
  }

  getMyProgram() {
    return this.http.get<MyProgramResponse>(this.programUrl, { withCredentials: true });
  }

  /**
   * Get authenticated student's published Results & Grades
   */
  getMyResults() {
    return this.http.get<MyResultsResponse>(`${this.url}/my-results`, { withCredentials: true });
  }

  /**
   * Get academic calendar for the student's enrollment
   */
  getAcademicCalendar(academicYearId?: number) {
    let params = new HttpParams();
    if (academicYearId) {
      params = params.set('academic_year_id', academicYearId);
    }
    return this.http.get<AcademicCalendarResponse>(`${this.url}/academic-calendar`, { params, withCredentials: true });
  }

  /**
   * Published notices visible to students
   */
  getMyNotices(page = 1, limit = 5) {
    const params = new HttpParams().set('page', page).set('limit', limit);
    return this.http.get<StudentNoticesResponse>(`${this.url}/notices`, { params, withCredentials: true });
  }
}

export interface StudentNotice {
  id: number;
  title: string;
  description: string;
  priority: 'normal' | 'important' | 'urgent';
  publish_date: string;
  creator_name: string;
}

export interface StudentNoticesResponse {
  success: boolean;
  data: StudentNotice[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}
