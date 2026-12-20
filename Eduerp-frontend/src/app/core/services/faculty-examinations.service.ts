import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type ExamType = 'mid_semester' | 'end_semester' | 'practical' | 'supplementary';
export type QuestionType = 'mcq' | 'true_false' | 'short_answer' | 'long_answer' | 'practical';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type QuestionStatus = 'draft' | 'ready' | 'locked' | 'archived';
export type PaperStatus = 'draft' | 'submitted' | 'under_review' | 'changes_requested' | 'approved' | 'archived';

export interface ExamSubject {
  course_subject_id: number; subject_code: string; subject_name: string; subject_type: string;
  course_name: string; semester_id: number; semester_name: string; academic_years: { id: number; name: string }[];
}
export interface SyllabusUnit { id: number; title: string; topics: { id: number; title: string }[] }
export interface ExamScheduleRow {
  schedule_id: number; examination_id: number; exam_title: string; exam_code: string; exam_type: ExamType; exam_status: string;
  academic_year_id: number; academic_year_name: string; semester_id: number; semester_name: string; course_name: string;
  course_subject_id: number; subject_code: string; subject_name: string; exam_date: string; start_time: string; end_time: string;
  duration_minutes: number; room: string | null; max_marks: number; passing_marks: number; roles: string[];
  is_invigilator: boolean; is_subject_faculty: boolean;
}
export interface ExamDuty {
  key: string; schedule_id: number; duty: string; status: string; exam_title: string; exam_type: ExamType;
  subject_code: string; subject_name: string; course_name: string; semester_name: string;
  exam_date: string; start_time: string; end_time: string; venue: string | null; instructions: string; paper_id?: number | null;
}
export interface ExamSummary {
  upcoming_exams: number; upcoming_invigilation: number; questions: number | null; papers: number | null;
  papers_by_status: Partial<Record<PaperStatus, number>> | null; pending_papers: number | null; setup_pending: boolean;
}
export interface Question {
  id: number; course_subject_id: number; unit_id: number | null; topic_id: number | null; question_type: QuestionType;
  question_text: string; options: string[] | null; marks: number; difficulty: Difficulty; status: QuestionStatus;
  subject_code: string; subject_name: string; unit_title: string | null; topic_title: string | null;
  answer_key?: string | null; guidance?: string | null; section_label?: string;
}
export interface QuestionInput {
  course_subject_id: number; unit_id?: number | null; topic_id?: number | null; question_type: QuestionType; question_text: string;
  options?: string[] | null; answer_key?: string | null; guidance?: string | null; marks: number; difficulty: Difficulty; status: 'draft' | 'ready';
}
export interface Paged<T> { data: T[]; pagination: { page: number; limit: number; total: number; totalPages: number } }
export interface QuestionPaper {
  id: number; schedule_id: number; title: string; instructions: string | null; status: PaperStatus; reviewer_comment: string | null; version: number;
  submitted_at: string | null; reviewed_at: string | null; exam_title: string; exam_type: ExamType; exam_status: string;
  academic_year_name: string; semester_name: string; subject_code: string; subject_name: string; course_subject_id: number;
  max_marks: number; exam_date: string; duration_minutes: number; question_count: number; question_marks: number;
}
export interface PaperDetail extends QuestionPaper {
  questions: Question[]; events: { action: string; from_status: string | null; to_status: string | null; comment: string | null; created_at: string }[];
  validation: { issues: string[]; total_marks: number; max_marks: number; question_count: number }; editable: boolean;
}
export interface PaperTarget extends ExamScheduleRow { paper: { id: number; status: PaperStatus } | null }

type Q = Record<string, string | number | null | undefined>;
const params = (q: Q = {}) => {
  let p = new HttpParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p = p.set(k, String(v));
  return p;
};

/** Faculty Examinations API. Identity comes from the session cookie, never from parameters. */
@Injectable({ providedIn: 'root' })
export class FacultyExaminationsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/faculty-examinations`;
  private get<T>(path: string, q?: Q) { return this.http.get<{ data: T }>(`${this.base}${path}`, { params: params(q) }).pipe(map(r => r.data)); }

  summary(): Observable<ExamSummary> { return this.get('/summary'); }
  subjects(): Observable<ExamSubject[]> { return this.get('/subjects'); }
  units(courseSubjectId: number): Observable<SyllabusUnit[]> { return this.get(`/subjects/${courseSubjectId}/units`); }
  schedule(q: Q): Observable<Paged<ExamScheduleRow>> { return this.get('/schedule', q); }
  duties(): Observable<ExamDuty[]> { return this.get('/duties'); }

  questions(q: Q): Observable<Paged<Question>> { return this.get('/questions', q); }
  question(id: number): Observable<Question> { return this.get(`/questions/${id}`); }
  createQuestion(body: QuestionInput): Observable<Question> { return this.http.post<{ data: Question }>(`${this.base}/questions`, body).pipe(map(r => r.data)); }
  updateQuestion(id: number, body: Partial<QuestionInput>): Observable<Question> { return this.http.patch<{ data: Question }>(`${this.base}/questions/${id}`, body).pipe(map(r => r.data)); }
  deleteQuestion(id: number): Observable<unknown> { return this.http.delete(`${this.base}/questions/${id}`); }

  targets(): Observable<PaperTarget[]> { return this.get('/paper-targets'); }
  papers(q: Q = {}): Observable<QuestionPaper[]> { return this.get('/papers', q); }
  paper(id: number): Observable<PaperDetail> { return this.get(`/papers/${id}`); }
  createPaper(body: { schedule_id: number; title: string; instructions?: string | null }): Observable<PaperDetail> {
    return this.http.post<{ data: PaperDetail }>(`${this.base}/papers`, body).pipe(map(r => r.data));
  }
  updatePaper(id: number, body: { title?: string; instructions?: string | null; questions?: { question_id: number; section_label: string }[] }): Observable<PaperDetail> {
    return this.http.patch<{ data: PaperDetail }>(`${this.base}/papers/${id}`, body).pipe(map(r => r.data));
  }
  submitPaper(id: number): Observable<PaperDetail> { return this.http.post<{ data: PaperDetail }>(`${this.base}/papers/${id}/submit`, {}).pipe(map(r => r.data)); }
  deletePaper(id: number): Observable<unknown> { return this.http.delete(`${this.base}/papers/${id}`); }
}
