import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';

export type PerformanceStatus = 'no_result' | 'backlogs' | 'low_attendance' | 'no_flag';
export type InterventionStatus = 'open' | 'in_progress' | 'follow_up_due' | 'resolved' | 'closed';
export type ConcernCategory =
  | 'low_attendance' | 'academic_performance' | 'subject_difficulty'
  | 'repeated_backlogs' | 'improvement_monitoring' | 'general_support';

export interface Pagination { page: number; limit: number; total: number; totalPages: number; }

export interface OverviewRow {
  id: number; studentCode: string; name: string; courseId: number; program: string; semesterId: number;
  semester: string; section: string | null; academicYear: string; sgpa: number | null; cgpa: number | null;
  resultStatus: string | null; attendancePct: number | null; backlogs: number; performanceStatus: PerformanceStatus;
}
export interface OverviewPage {
  success: boolean; data: OverviewRow[]; pagination: Pagination; meta: { minimumAttendance: number; statuses: PerformanceStatus[] };
}
export interface OverviewQuery {
  search?: string; courseId?: number | ''; semesterId?: number | ''; sectionId?: number | ''; academicYearId?: number | '';
  termSemesterId?: number | ''; status?: PerformanceStatus | ''; sortBy?: string; sortOrder?: 'asc' | 'desc'; page?: number; limit?: number;
}

export interface StudentProfile {
  id: number; studentCode: string; name: string; email: string | null; mobile: string | null; courseId: number; program: string;
  semesterId: number; semester: string; section: string | null; academicYearId: number; academicYear: string;
  admissionDate: string; enrollmentStatus: string;
}
export interface SemesterResultSummary {
  id: number; academicYearId: number; academicYear: string; semesterId: number; semester: string; semesterNumber: number | null;
  sgpa: number | null; creditsRegistered: number; creditsEarned: number; status: string; publishedAt: string | null; gradingScale: string;
}
export interface SubjectGradeRow {
  id: number; code: string; name: string; internalMarks: number | null; examMarks: number | null; totalMarks: number | null;
  maxMarks: number | null; percentage: number | null; grade: string | null; gradePoints: number | null; credits: number | null;
  resultStatus: string;
}
export interface Observation { type: 'strength' | 'attention'; subject: string; rule: string; }
export interface StudentAnalysis {
  profile: StudentProfile; semesters: SemesterResultSummary[]; selectedSemesterResultId: number | null; subjects: SubjectGradeRow[];
  cgpa: { cgpa: number | null; creditsEarned: number; creditsRegistered: number; calculatedAt: string } | null;
  unpublishedResults: number; backlogs: { code: string; name: string; resultStatus: string }[];
  attendance: { recorded: number; present: number; late: number; absent: number; excused: number; percentage: number | null; minimum: number };
  attendanceBySubject: { code: string; name: string; percentage: number | null }[]; observations: Observation[];
}

export interface SubjectOption { id: number; code: string; name: string; courseId: number; semesterId: number; }
export interface SubjectPerformance {
  success: boolean;
  subject: { id: number; code: string; name: string; program: string; semester: string; isElective: number; faculty: string[]; maxMarks: number | null };
  analysis: {
    students: number; withMarks: number; incomplete: number; averagePercentage: number | null; passPercentage: number | null;
    highest: number | null; lowest: number | null; attention: number; gradeDistribution: { grade: string; count: number }[];
  };
  data: { id: number; studentCode: string; name: string; internalMarks: number | null; examMarks: number | null; totalMarks: number | null;
    maxMarks: number | null; percentage: number | null; grade: string | null; resultStatus: string }[];
  pagination: Pagination;
}

export interface ComparisonTerm {
  id: number; label: string; gradingScale: string; gradingScaleId: number; sgpa: number | null; attendancePct: number | null;
  passedSubjects: number; backlogs: number; subjects: { code: string; name: string; percentage: number | null; grade: string | null; resultStatus: string }[];
}
export interface Comparison {
  profile: StudentProfile; previous: ComparisonTerm; current: ComparisonTerm; sameGradingScale: boolean;
  metrics: { key: string; label: string; previous: number | null; current: number | null; change: number | null; note: string | null }[];
  subjectChanges: { code: string; name: string; previous: number | null; current: number | null; change: number | null }[];
}

export interface Intervention {
  id: number; studentId: number; studentCode: string; studentName: string; category: ConcernCategory; context: string | null;
  remark: string; recommendedAction: string | null; assignedTo: number | null; assignedName: string | null;
  status: InterventionStatus; followUpDate: string | null; updatedAt: string;
}
export interface InterventionPage { success: boolean; data: Intervention[]; pagination: Pagination; }
export interface InterventionHistoryRow { id: number; action: string; fromStatus: string | null; toStatus: string | null; note: string | null; changedAt: string; changedBy: string | null; }
export interface InterventionInput {
  studentId: number; category: ConcernCategory; context?: string; remark: string; recommendedAction?: string;
  assignedTo?: number | null; status?: InterventionStatus; followUpDate?: string | null; note?: string;
}
export interface StaffOption { id: number; name: string; role: string; }

@Injectable({ providedIn: 'root' })
export class StudentPerformanceService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/student-performance`;

  private params(query: object): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') p = p.set(k, String(v));
    return p;
  }
  private get<T>(path: string, query: object = {}) {
    return this.http.get<T>(`${this.url}${path}`, { params: this.params(query), withCredentials: true });
  }

  overview(query: OverviewQuery) { return this.get<OverviewPage>('/overview', query); }
  analysis(studentId: number, semesterResultId?: number | null) {
    return this.get<{ success: boolean; data: StudentAnalysis }>(`/students/${studentId}/analysis`, { semesterResultId });
  }
  comparison(studentId: number, first: number, second: number) {
    return this.get<{ success: boolean; data: Comparison }>(`/students/${studentId}/comparison`, { first, second });
  }
  subjectOptions(query: { courseId?: number | ''; semesterId?: number | '' }) {
    return this.get<{ success: boolean; data: SubjectOption[] }>('/subject-options', query);
  }
  subject(query: { courseSubjectId: number; academicYearId?: number | ''; sectionId?: number | ''; page?: number; limit?: number }) {
    return this.get<SubjectPerformance>('/subjects', query);
  }
  staff() { return this.get<{ success: boolean; data: StaffOption[] }>('/staff'); }
  interventions(query: object) { return this.get<InterventionPage>('/interventions', query); }
  createIntervention(body: InterventionInput) {
    return this.http.post<{ success: boolean; data: { id: number } }>(`${this.url}/interventions`, body, { withCredentials: true });
  }
  updateIntervention(id: number, body: Partial<InterventionInput>) {
    return this.http.patch<{ success: boolean; data: { id: number } }>(`${this.url}/interventions/${id}`, body, { withCredentials: true });
  }
  interventionHistory(id: number) {
    return this.get<{ success: boolean; data: InterventionHistoryRow[] }>(`/interventions/${id}/history`);
  }
}

export const STATUS_LABELS: Record<PerformanceStatus, string> = {
  no_result: 'No published result', backlogs: 'Has backlogs', low_attendance: 'Low attendance', no_flag: 'No flag'
};
export const CATEGORY_LABELS: Record<ConcernCategory, string> = {
  low_attendance: 'Low Attendance', academic_performance: 'Academic Performance Concern', subject_difficulty: 'Subject Difficulty',
  repeated_backlogs: 'Repeated Backlogs', improvement_monitoring: 'Improvement Monitoring', general_support: 'General Academic Support'
};
export const INTERVENTION_LABELS: Record<InterventionStatus, string> = {
  open: 'Open', in_progress: 'In Progress', follow_up_due: 'Follow-up Due', resolved: 'Resolved', closed: 'Closed'
};

/** Extracts the API error message so every tab reports failures the same way. */
export function apiMessage(error: unknown, fallback: string): string {
  const e = error as { status?: number; error?: { message?: string } };
  if (e?.status === 403) return 'You do not have permission to view this data.';
  return e?.error?.message || fallback;
}

/** Builds a CSV string with every cell quoted and formula-leading characters neutralised. */
export function toCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  return [headers, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

export function downloadCsv(filename: string, csv: string): void {
  const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
