import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MyTimetable } from './my-timetable';

function entry(id: number, weekday: number, start: string, end: string, type: 'theory' | 'practical', code = 'SUB-1') {
  return {
    id, allocation_id: id, weekday, start_time: start, end_time: end, room: 'Room 101', session_type: type, notes: null,
    effective_from: null, effective_to: null, status: 'active', publication_status: 'published', subject_id: 1,
    subject_name: 'Subject One', subject_code: code, faculty_id: 1, faculty_name: 'Faculty One', course_id: 1, course_name: 'Course',
    semester_id: 1, semester_name: 'Sem-1', section_id: 1, section_name: 'A', academic_year_id: 1, academic_year_name: '2026-27',
    batch_id: null, batch_name: null,
  };
}

function expectFullWorkspace(page: HTMLElement): void {
  expect(page.querySelectorAll('.seg button').length).toBeGreaterThanOrEqual(2);
  expect(page.querySelector('.range-btn')).toBeTruthy();
  expect(page.querySelector('.today-btn')).toBeTruthy();
  expect(page.querySelectorAll('.day-head').length).toBe(7);
  expect(page.querySelector('.cal-body')).toBeTruthy();
  expect(page.querySelector('.next-card')).toBeTruthy();
  expect(page.querySelector('.timeline, .sp-empty')).toBeTruthy();
  expect(page.querySelectorAll('.bar-col').length).toBe(7);
  expect(page.querySelector('.subject-summary')).toBeTruthy();
}

describe('MyTimetable', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [MyTimetable], providers: [provideHttpClient(), provideHttpClientTesting()] }));

  function setup() {
    const fixture = TestBed.createComponent(MyTimetable);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    const requests = http.match(req => req.url.endsWith('/timetable'));
    return { fixture, http, requests, page: fixture.nativeElement as HTMLElement };
  }

  it('renders the week from published entries and keeps KPIs, chart and summary in sync', () => {
    const { fixture, requests, page } = setup();
    expect(requests.length).toBe(2);
    expect(requests.every(r => r.request.withCredentials)).toBe(true);
    const data = Array.from({ length: 7 }, (_, i) => [entry(i * 2 + 1, i + 1, '09:00', '10:00', 'theory'), entry(i * 2 + 2, i + 1, '23:00', '23:30', 'practical', 'SUB-2')]).flat();
    requests.forEach(r => r.flush({ success: true, data }));
    fixture.detectChanges();

    expect(page.querySelector('h1')?.textContent).toContain('My Timetable');
    expectFullWorkspace(page);
    expect(page.querySelectorAll('.slot').length).toBe(14);
    expect(page.querySelectorAll('.day-head').length).toBe(7);
    expect(page.querySelectorAll('.bar-col').length).toBe(7);
    expect(page.querySelector('.kpi-copy strong')?.textContent?.trim()).toBe('14');
    expect(page.textContent).toContain('1.5h');
    expect(page.querySelectorAll('.subject-list > li').length).toBe(2);

    page.querySelector<HTMLButtonElement>('.slot')?.click();
    fixture.detectChanges();
    expect(page.querySelector('[role="dialog"]')?.textContent).toContain('Subject One');
  });

  it('filters by session type and explains an empty result', () => {
    const { fixture, requests, page } = setup();
    const data = [entry(1, 1, '09:00', '10:00', 'theory'), entry(2, 2, '09:00', '10:00', 'theory')];
    requests.forEach(r => r.flush({ success: true, data }));
    fixture.detectChanges();
    fixture.componentInstance.typeFilter.set('practical');
    fixture.detectChanges();
    expect(page.textContent).toContain('No matching classes');
  });

  it('shows retry on failure and a not-published state when nothing is returned', () => {
    const first = setup();
    first.requests.forEach(r => r.flush({}, { status: 500, statusText: 'Server Error' }));
    first.fixture.detectChanges();
    expect(first.page.querySelector('[role="alert"]')?.textContent).toContain('Retry');
    first.page.querySelector<HTMLButtonElement>('.notice-bar .link-btn')?.click();
    first.fixture.detectChanges();
    const retried = first.http.match(req => req.url.endsWith('/timetable'));
    expect(retried.length).toBe(2);
    retried.forEach(r => r.flush({ success: true, data: [] }));
    first.fixture.detectChanges();
    expect(first.page.textContent).toContain('Timetable not published yet');
    expectFullWorkspace(first.page);
    expect(first.page.querySelector('.slot')).toBeNull();
    expect(first.page.querySelector('.kpi-copy strong')?.textContent?.trim()).toBe('0');
    expect(first.page.querySelector<HTMLButtonElement>('.tool-btn:last-of-type')?.disabled).toBe(true);
  });

  it('keeps the whole workspace but shows unavailable (not zero) when the backend failed', () => {
    const { fixture, requests, page } = setup();
    requests.forEach(r => r.flush({}, { status: 500, statusText: 'Server Error' }));
    fixture.detectChanges();
    expectFullWorkspace(page);
    expect(page.querySelector('.kpi-copy strong')?.textContent?.trim()).toBe('—');
    expect(page.querySelector('.bar-value')?.textContent?.trim()).toBe('—');
  });
});
