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
}

export interface MySubjectsResponse {
  success: boolean;
  data: {
    student_id: string;
    course_id: number;
    semester_id: number;
    section_id: number | null;
    batch_id: number | null;
    academic_year_id: number;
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
    events: AcademicCalendarEvent[];
  };
}

@Injectable({ providedIn: 'root' })
export class StudentPortalService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/student-portal`;

  /**
   * Get authenticated student's enrolled subjects for current semester
   */
  getMySubjects() {
    return this.http.get<MySubjectsResponse>(`${this.url}/my-subjects`, { withCredentials: true });
  }

  /**
   * Get authenticated student's curriculum roadmap with semester-wise subjects
   */
  getMyCurriculum() {
    return this.http.get<MyCurriculumResponse>(`${this.url}/my-curriculum`, { withCredentials: true });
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
