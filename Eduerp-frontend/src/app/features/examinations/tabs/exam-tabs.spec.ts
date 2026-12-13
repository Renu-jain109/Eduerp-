import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Examination } from '../../../core/models/examination.model';
import { AdmitCardsTab } from './admit-cards-tab';
import { EligibilityTab } from './eligibility-tab';
import { ReportsTab } from './reports-tab';
import { AuditLogTab } from './audit-log-tab';
import { QuestionPapersTab } from './question-papers-tab';
import { ScheduleTab } from './schedule-tab';

const exam: Examination = {
  id: 7, title: 'End Semester 2026', code: 'EXM-7', academic_year_id: 1, course_id: 2, semester_id: 3, exam_type: 'end_semester',
  status: 'scheduled', academic_year_name: '2026-27', course_name: 'BCA', semester_name: 'Semester 1', schedule_count: 2,
  schedules: [
    { id: 11, course_subject_id: 21, subject_name: 'Maths', subject_code: 'M1', exam_date: '2026-12-20', start_time: '10:00', end_time: '12:00', room: 'A1', max_marks: 100, passing_marks: 40, invigilator_id: null },
    { id: 12, course_subject_id: 22, subject_name: 'Physics', subject_code: 'P1', exam_date: '2026-12-22', start_time: '10:00', end_time: '12:00', room: null, max_marks: 100, passing_marks: 40, invigilator_id: null },
  ],
};

function setup<T>(type: Type<T>) {
  TestBed.configureTestingModule({ imports: [type], providers: [provideHttpClient(), provideHttpClientTesting()] });
  const fixture = TestBed.createComponent(type);
  fixture.detectChanges();
  const http = TestBed.inject(HttpTestingController);
  // Flush the exam picker list request (and any other initial loads).
  http.match(r => r.url.endsWith('/examinations')).forEach(r => r.flush({ data: [], pagination: { page: 1, total: 0, totalPages: 0 } }));
  return { fixture, component: fixture.componentInstance, http, el: fixture.nativeElement as HTMLElement };
}

describe('Examination tabs', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify({ ignoreCancelled: true }));

  it('Admit Cards tab loads and issues cards through the same endpoints as the details dialog', () => {
    const { component, http, fixture, el } = setup(AdmitCardsTab);
    component.select(exam);
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/examinations/7/admit-cards')).flush({ data: [
      { id: 1, admit_card_number: 'abc', status: 'issued', student_id: 'S1', full_name: 'Asha' },
      { id: 2, admit_card_number: 'def', status: 'revoked', student_id: 'S2', full_name: 'Ravi' },
    ] });
    fixture.detectChanges();
    expect(component.issuedCount()).toBe(1);
    expect(el.textContent).not.toContain('Coming Soon');
    component.search.set('ravi');
    expect(component.filtered().map(c => c.id)).toEqual([2]);
    component.issue();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/examinations/7/admit-cards')).flush({ data: { issued: 0 } });
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/examinations/7/admit-cards')).flush({ data: [] });
  });

  it('Eligibility tab requires a reason before calling the override API', () => {
    const { component, http } = setup(EligibilityTab);
    component.select(exam);
    http.expectOne(r => r.url.endsWith('/examinations/7/eligibility')).flush({ data: [
      { id: 5, student_id: 1, student_name: 'Asha', subject_name: 'Maths', eligible: 0, reason: 'Attendance 60% below required 75%', overridden_by: null, overridden_at: null },
      { id: 6, student_id: 1, student_name: 'Asha', subject_name: 'Physics', eligible: 1, reason: null, overridden_by: null, overridden_at: null },
    ] });
    expect(component.counts()).toEqual({ eligible: 1, ineligible: 1, overridden: 0 });
    component.status.set('ineligible');
    expect(component.filtered().map(r => r.id)).toEqual([5]);
    const dialog = { close: () => undefined } as HTMLDialogElement;
    component.target.set(component.rows()[0]);
    component.reason = '   ';
    component.submitOverride(dialog);
    expect(component.overrideError()).toContain('reason');
    http.expectNone(r => r.method === 'PATCH');
    component.reason = 'Medical leave';
    component.submitOverride(dialog);
    const req = http.expectOne(r => r.method === 'PATCH' && r.url.endsWith('/examinations/eligibility/5/override'));
    expect(req.request.body).toEqual({ reason: 'Medical leave' });
    req.flush({ success: true });
    http.expectOne(r => r.url.endsWith('/examinations/7/eligibility')).flush({ data: [] });
  });

  it('Reports tab computes statistics from the results API', () => {
    const { component, http } = setup(ReportsTab);
    component.select(exam);
    http.expectOne(r => r.url.endsWith('/examinations/7/results')).flush({ data: [
      { student_id: 1, student_name: 'Asha', enrollment_no: 'E1', total_obtained: 150, total_max: 200, overall_pass: true, subjects: [{ subject_name: 'Maths', marks_obtained: 80, max_marks: 100, passing_marks: 40, passed: true }, { subject_name: 'Physics', marks_obtained: 70, max_marks: 100, passing_marks: 40, passed: true }] },
      { student_id: 2, student_name: 'Ravi', enrollment_no: 'E2', total_obtained: 70, total_max: 200, overall_pass: false, subjects: [{ subject_name: 'Maths', marks_obtained: 30, max_marks: 100, passing_marks: 40, passed: false }, { subject_name: 'Physics', marks_obtained: 40, max_marks: 100, passing_marks: 40, passed: true }] },
    ] });
    http.expectOne(r => r.url.endsWith('/examinations/7/eligibility')).flush({ data: [] });
    expect(component.passed()).toBe(1);
    expect(component.passRate()).toBe(50);
    expect(component.averagePercent()).toBe('55.0');
    expect(component.subjects().find(s => s.subject === 'Maths')).toMatchObject({ candidates: 2, passed: 1, highest: 80 });
  });

  it('Audit Log tab only requests examination entries from the activity log', () => {
    const { http } = setup(AuditLogTab);
    http.expectOne(r => r.url.endsWith('/activity-log/filters')).flush({ data: { actions: ['created', 'updated'] } });
    const req = http.expectOne(r => r.url.endsWith('/activity-log'));
    expect(req.request.params.get('module')).toBe('examinations');
    req.flush({ success: true, data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } });
  });

  it('Question Papers tab reports the missing backend instead of offering uploads', () => {
    const { el } = setup(QuestionPapersTab);
    expect(el.textContent).toContain('not available yet');
    expect(el.querySelector('input[type=file]')).toBeNull();
  });

  it('Schedule tab filters subjects and only allows editing draft or scheduled exams', () => {
    const { component } = setup(ScheduleTab);
    component.exam.set(exam);
    expect(component.editable()).toBe(true);
    component.subject.set('22');
    expect(component.rows().map(s => s.id)).toEqual([12]);
    component.exam.set({ ...exam, status: 'completed' });
    expect(component.editable()).toBe(false);
  });
});
