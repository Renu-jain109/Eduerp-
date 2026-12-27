import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { MentoringGuidance } from './mentoring-guidance';

describe('Student Mentoring & Guidance', () => {
  it('shows the mentor, sessions and follow-ups, and an empty state without a mentor', () => {
    TestBed.configureTestingModule({ imports: [MentoringGuidance], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(MentoringGuidance);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/student-services/mentoring')).flush({ data: {
      mentor: { status: 'active', allocated_on: '2026-12-11', name: 'Riddhima', department: 'CSE', designation: 'Professor' },
      cases: [{ id: 3, category: 'academic', title: 'Study plan', status: 'active', opened_on: '2026-12-01', next_follow_up: '2099-01-01', resolved_on: null }],
      sessions: [{ id: 1, case_id: 3, session_date: '2099-01-01', session_time: '10:00', mode: 'in_person', duration_minutes: 30, status: 'scheduled' }],
      plans: [{ id: 1, case_id: 3, title: 'Revise unit 2', details: null, due_date: '2026-01-01', status: 'open', overdue: true }],
      summary: { active_cases: 1, upcoming_sessions: 1, open_actions: 1, next_follow_up: '2099-01-01' },
    } });
    fixture.detectChanges();
    const text: string = fixture.nativeElement.textContent;
    expect(text).toContain('Riddhima');
    expect(text).toContain('Study plan');
    expect(text).toContain('Overdue');
    fixture.componentInstance.load();
    http.expectOne(r => r.url.endsWith('/student-services/mentoring')).flush({ data: { mentor: null, cases: [], sessions: [], plans: [], summary: { active_cases: 0, upcoming_sessions: 0, open_actions: 0, next_follow_up: null } } });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No mentor has been assigned');
  });
});
