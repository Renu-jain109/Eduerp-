import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Assignments } from './assignments';
import { StudentAssignment } from '../../../core/services/student-services.service';

const row = (o: Partial<StudentAssignment> = {}): StudentAssignment => ({ id: 1, code: 'ASS-1001', title: 'Lists', description: null, max_marks: 10, due_at: '2099-01-01 23:59', publish_at: null,
  subject_code: 'CS1', subject_name: 'DS', faculty_name: 'Dr X', state: 'pending', can_submit: true, submission: null, ...o });

describe('Student Assignments', () => {
  it('lists, filters and submits an assignment; empty answer is refused locally', () => {
    TestBed.configureTestingModule({ imports: [Assignments], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(Assignments);
    const http = TestBed.inject(HttpTestingController);
    const c = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/student-services/assignments')).flush({ data: { data: [row(), row({ id: 2, state: 'graded', can_submit: false, submission: { id: 9, submitted_at: 'x', remarks: 'a', late: false, status: 'reviewed', marks: 8, feedback: 'Good' } })], summary: {} } });
    fixture.detectChanges();
    expect(c.count('pending')).toBe(1);
    c.filter.set('graded'); expect(c.visible().map(r => r.id)).toEqual([2]);
    c.view(c.rows()[0]); c.submit();
    expect(c.formError()).toContain('Write');
    c.answer.set('My answer'); c.submit();
    const req = http.expectOne(r => r.url.endsWith('/student-services/assignments/1/submit'));
    expect(req.request.body).toEqual({ remarks: 'My answer' });
    req.flush({ data: row({ state: 'submitted', can_submit: false, submission: { id: 10, submitted_at: 'now', remarks: 'My answer', late: false, status: 'submitted', marks: null, feedback: null } }) });
    expect(c.rows()[0].state).toBe('submitted');
    expect(c.toast()).toContain('submitted');
  });
});

describe('Student Assignments page states', () => {
  const setup = () => {
    TestBed.configureTestingModule({ imports: [Assignments], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(Assignments);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    return { fixture, http, text: () => (fixture.nativeElement as HTMLElement).textContent ?? '' };
  };
  const url = (r: { url: string }) => r.url.endsWith('/student-services/assignments');

  it('keeps hero, summary, tabs, filters and side panels when there are no assignments', () => {
    const { fixture, http, text } = setup();
    http.expectOne(url).flush({ data: { data: [], summary: {}, context: { program: 'B.Sc Physics', semester_name: 'Sem 2', semester_number: 2, academic_year_name: 'AY 2026-27' } } });
    fixture.detectChanges();
    for (const t of ['Assignments', 'Sem 2', 'Total Assignments', 'To Do', 'Submitted', 'Graded', 'Next deadline', 'Assignment activity', 'Recent feedback', 'No assignments yet']) expect(text()).toContain(t);
    const hero = fixture.nativeElement.querySelector('.as-hero').textContent;
    expect(hero).toContain('Your coursework, all in one place.');
    expect(hero).not.toContain('B.Sc Physics');
    expect(hero).not.toContain('AY 2026-27');
    expect(text()).not.toContain('Unavailable right now');
  });

  it('shows an error (not the empty state) when the API fails', () => {
    const { fixture, http, text } = setup();
    http.expectOne(url).flush({ message: 'boom' }, { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect(text()).toContain('boom');
    expect(text()).toContain('Unavailable right now');
    expect(text()).not.toContain('No assignments yet');
  });

  it('counts To Do as pending+overdue and never shows submitted work as the next deadline', () => {
    const { fixture, http } = setup();
    http.expectOne(url).flush({ data: { data: [row({ id: 1, state: 'overdue', due_at: '2020-01-01 10:00' }), row({ id: 2, state: 'pending', due_at: '2099-01-01 10:00' }),
      row({ id: 3, state: 'submitted', can_submit: false, due_at: '2020-02-01 10:00' })], summary: {} } });
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(c.todoCount()).toBe(2);
    expect(c.nextDeadline()?.id).toBe(2);
    c.filter.set('todo'); expect(c.visible().map(r => r.id)).toEqual([1, 2]);
  });
});
