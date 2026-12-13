import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';

export type ResultStatus = 'draft' | 'under_review' | 'approved' | 'published' | 'locked';
export type SubjectResultStatus = 'pass' | 'fail' | 'absent' | 'incomplete' | 'supplementary';

export interface GradeBand {
  id: number;
  scale_id: number;
  grade_letter: string;
  min_percentage: number;
  max_percentage: number;
  grade_points: number;
  is_pass: number;
}

export interface GradingScale {
  id: number;
  name: string;
  description: string | null;
  is_default: number;
  is_active: number;
  created_at: string;
  bands: GradeBand[];
}
export interface ScaleInput { name: string; description: string; bands: { grade_letter: string; min_percentage: number; max_percentage: number; grade_points: number; is_pass: boolean }[]; }

export interface SubjectGrade {
  id: number;
  course_subject_id: number;
  subject_name: string;
  subject_code: string;
  exam_marks: number | null;
  internal_marks: number | null;
  total_marks: number | null;
  max_total_marks: number | null;
  percentage: number | null;
  grade_letter: string | null;
  grade_points: number | null;
  credits: number | null;
  credits_earned: number | null;
  result_status: SubjectResultStatus;
}

export interface SemesterResult {
  id: number;
  academic_year_id: number;
  academic_year_name: string;
  semester_id: number;
  semester_name: string;
  sgpa: number | null;
  total_credits_registered: number;
  total_credits_earned: number;
  status: ResultStatus;
  generated_at: string | null;
  published_at: string | null;
  locked_at: string | null;
  subjects: SubjectGrade[];
}

export interface Transcript {
  studentId: number;
  semesters: SemesterResult[];
  cgpa: { cgpa: number | null; total_credits_earned: number; total_credits_registered: number } | null;
}

export interface ResultReportRow {
  student_id: number;
  student_name: string;
  enrollment_no: string;
  semester_result_id: number;
  sgpa: number | null;
  status: ResultStatus;
  total_credits_registered: number;
  total_credits_earned: number;
  subjects: SubjectGrade[];
  pass_count: number;
  fail_count: number;
  absent_count: number;
}

export interface AdminResultRow {
  id: number; student_id: number; student_name: string; enrollment_no: string; academic_year: string;
  department: string; course: string; semester: string; status: ResultStatus; sgpa: number | null; cgpa: number | null;
  pass_count: number; fail_count: number; absent_count: number; supplementary_count: number; incomplete_count: number;
}
export interface AdminResultReport {
  summary: { total: number; published: number; pending: number; backlogs: number; average_sgpa: number | null; passed_subjects?: number; failed_subjects?: number; absent_subjects?: number; supplementary_subjects?: number; incomplete_subjects?: number };
  rows: AdminResultRow[]; page: number; limit: number;
}

@Injectable({ providedIn: 'root' })
export class ResultsService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/results`;

  private params(query: Record<string, string | number>) {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(query)) if (v !== '') p = p.set(k, String(v));
    return p;
  }

  listScales() {
    return this.http.get<{ success: boolean; data: GradingScale[] }>(`${this.url}/scales`, { withCredentials: true });
  }
  createScale(input: ScaleInput) { return this.http.post<{success: boolean; data: {id: number}}>(`${this.url}/scales`, input, {withCredentials: true}); }
  updateScale(id: number, input: ScaleInput) { return this.http.put<{success: boolean; data: {id: number}}>(`${this.url}/scales/${id}`, input, {withCredentials: true}); }
  setDefaultScale(id: number) { return this.http.post<{success: boolean; data: {id: number}}>(`${this.url}/scales/${id}/default`, null, {withCredentials: true}); }

  getAdminReport(filters: Record<string, string | number>) {
    return this.http.get<{ success: boolean; data: AdminResultReport }>(`${this.url}/admin-report`, { params: this.params(filters), withCredentials: true });
  }
  getAdminReportSnapshot(filters: Record<string, string | number>) {
    return this.http.get<{success: boolean; data: AdminResultRow[]}>(`${this.url}/admin-report-snapshot`, {params: this.params(filters), withCredentials: true});
  }

  generateSemesterResult(studentId: number, semesterId: number, academicYearId: number) {
    return this.http.post<{ success: boolean; data: { semesterResultId: number; sgpa: number | null } }>(
      `${this.url}/generate/${studentId}`,
      { semesterId, academicYearId },
      { withCredentials: true }
    );
  }

  generateBulkResults(semesterId: number, academicYearId: number) {
    return this.http.post<{ success: boolean; data: { studentId: number; semesterResultId?: number; error?: string }[] }>(
      `${this.url}/generate/bulk`,
      { semesterId, academicYearId },
      { withCredentials: true }
    );
  }

  approveResult(semesterResultId: number) {
    return this.http.post<{ success: boolean; data: { approved: boolean } }>(
      `${this.url}/semester-results/${semesterResultId}/approve`,
      null,
      { withCredentials: true }
    );
  }

  publishResult(semesterResultId: number) {
    return this.http.post<{ success: boolean; data: { published: boolean } }>(
      `${this.url}/semester-results/${semesterResultId}/publish`,
      null,
      { withCredentials: true }
    );
  }

  lockResult(semesterResultId: number) {
    return this.http.post<{ success: boolean; data: { locked: boolean } }>(
      `${this.url}/semester-results/${semesterResultId}/lock`,
      null,
      { withCredentials: true }
    );
  }

  publishBulk(semesterId: number, academicYearId: number) {
    return this.http.post<{ success: boolean; data: { published: number } }>(
      `${this.url}/publish/bulk`,
      { semesterId, academicYearId },
      { withCredentials: true }
    );
  }

  correctSubjectGrade(subjectGradeId: number, changes: Record<string, unknown>, reason: string) {
    return this.http.patch<{ success: boolean; data: { corrected: boolean; sgpa: number | null } }>(
      `${this.url}/subject-grades/${subjectGradeId}/correct`,
      { changes, reason },
      { withCredentials: true }
    );
  }

  recalculateCGPA(studentId: number) {
    return this.http.post<{ success: boolean; data: { studentId: number; cgpa: number | null } }>(
      `${this.url}/cgpa/recalculate/${studentId}`,
      null,
      { withCredentials: true }
    );
  }

  getMyTranscript() {
    return this.http.get<{ success: boolean; data: Transcript }>(`${this.url}/transcript/me`, { withCredentials: true });
  }

  getStudentTranscript(studentId: number) {
    return this.http.get<{ success: boolean; data: Transcript }>(`${this.url}/transcript/${studentId}`, { withCredentials: true });
  }

  getResultReport(semesterId: number, academicYearId: number) {
    return this.http.get<{ success: boolean; data: ResultReportRow[] }>(
      `${this.url}/report`,
      { params: this.params({ semesterId, academicYearId }), withCredentials: true }
    );
  }

  markSupplementary(subjectGradeId: number) {
    return this.http.patch<{ success: boolean; data: { marked: boolean } }>(
      `${this.url}/subject-grades/${subjectGradeId}/supplementary`,
      null,
      { withCredentials: true }
    );
  }

  updateSupplementaryResult(subjectGradeId: number, newMarks: number) {
    return this.http.patch<{ success: boolean; data: { updated: boolean; gradeLetter: string | null; resultStatus: string; sgpa: number | null } }>(
      `${this.url}/subject-grades/${subjectGradeId}/supplementary/update`,
      { newMarks },
      { withCredentials: true }
    );
  }
}
