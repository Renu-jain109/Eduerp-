import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { Router, provideRouter } from '@angular/router';
import { AcademicYearService } from '../../../core/services/academic-year.service';
import { MySubjects, attendanceStat, campusNow, nextOccurrence } from './my-subjects';

const subject = (o: Record<string, unknown> = {}) => ({ id: 1, code: 'SUB-1', name: 'Subject One', subject_type: 'theory', credits: 3, course_subject_id: 1, is_elective: false,
  faculty_name: 'Faculty One', has_syllabus: false, syllabus: null, ...o });
const term = { academic_year_id: 36, academic_year_name: '2026-27', semester_id: 32, semester_name: 'Sem-1', is_current: true };
const payload = (o: Record<string, unknown> = {}) => ({ success: true, data: { academic_year_id: 36, academic_year_name: '2026-27', semester_id: 32, semester_name: 'Sem-1', is_current_term: true,
  curriculum_scope: 'live', terms: [term], summary: { subjects: 3, credits: 9, core: 3, elective: 0 }, timetable: { published: 0, allocations: 0 },
  subjects: [subject(), subject({ id: 2, code: 'SUB-2', name: 'Subject Two', faculty_name: null }), subject({ id: 3, code: 'SUB-3', name: 'Lab Three', subject_type: 'practical', is_elective: true })], ...o } });

function setup(opts: { tt?: unknown; attendance?: unknown[] | null; timetable?: unknown[] | 'error'; materials?: { subject_name: string; subject_id?: number }[]; assignments?: unknown[]; data?: Record<string, unknown> } = {}) {
  TestBed.configureTestingModule({ imports: [MySubjects], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
  const fixture = TestBed.createComponent(MySubjects);
  const http = TestBed.inject(HttpTestingController);
  fixture.detectChanges();
  http.expectOne(r => r.url.endsWith('/student-portal/my-subjects')).flush(payload({ ...(opts.tt ? { timetable: opts.tt } : {}), ...(opts.data ?? {}) }));
  const att = opts.attendance === undefined ? [{ semester_id: 32, semester_name: 'Sem-1', subject_id: 1, subject_code: 'SUB-1', subject_name: 'Subject One', present: '3', absent: '1', late: '0', excused: '0' }] : opts.attendance;
  if (att === null) http.expectOne(r => r.url.endsWith('/dashboard/student/attendance')).flush({}, { status: 500, statusText: 'x' });
  else http.expectOne(r => r.url.endsWith('/dashboard/student/attendance')).flush({ data: { subjects: [], records: att } });
  http.expectOne(r => r.url.endsWith('/attendance/policy')).flush({ data: { minimumPercentage: 75 } });
  http.expectOne(r => r.url.endsWith('/study-materials/student')).flush({ data: opts.materials ?? [] });
  http.expectOne(r => r.url.endsWith('/student-services/assignments')).flush({ data: { data: opts.assignments ?? [], summary: {} } });
  const tt = http.expectOne(r => r.url.endsWith('/timetable'));
  if (opts.timetable === 'error') tt.flush({}, { status: 500, statusText: 'x' }); else tt.flush({ success: true, data: opts.timetable ?? [] });
  fixture.detectChanges();
  return { fixture, http, page: fixture.nativeElement as HTMLElement, c: fixture.componentInstance };
}

describe('MySubjects: calculations', () => {
  it('uses the institutional attendance rule and tells no records from a genuine 0%', () => {
    expect(attendanceStat(3, 1, 1, 2)).toMatchObject({ attended: 4, total: 5, pct: 80 });
    expect(attendanceStat(0, 0, 1, 0).pct).toBe(0);
    expect(attendanceStat(0, 0, 0, 2).pct).toBeNull();
  });

  it('finds the next class with date, time and room, honouring effective dates and the weekly repeat', () => {
    const now = { date: '2026-12-17', weekday: 4, minutes: 10 * 60 }; // Thursday 10:00
    const e = (weekday: number, start: string, room: string | null, from: string | null = null, to: string | null = null) =>
      ({ weekday, start_time: start, end_time: '11:00', room, effective_from: from, effective_to: to }) as never;
    expect(nextOccurrence([e(4, '09:00', 'A1')], now)).toMatchObject({ label: 'Thu, 24/12', time: '09:00', room: 'A1' });
    expect(nextOccurrence([e(4, '11:30', 'A2')], now)).toMatchObject({ label: 'Today', time: '11:30', room: 'A2' });
    expect(nextOccurrence([e(5, '08:00', null)], now)).toMatchObject({ label: 'Tomorrow', room: null });
    expect(nextOccurrence([e(5, '08:00', 'B', null, '2026-12-17')], now)).toBeNull();
    expect(nextOccurrence([], now)).toBeNull();
    expect(campusNow(new Date('2026-12-17T20:00:00Z')).date).toBe('2026-12-18'); // 01:30 IST next day
  });
});

describe('MySubjects: page', () => {
  it('shows subjects, attendance counts, a genuine 0% apart from no records, and a below-minimum text flag', () => {
    const { page, c } = setup({ attendance: [
      { semester_id: 32, semester_name: 'Sem-1', subject_id: 1, subject_code: 'SUB-1', subject_name: 'Subject One', present: '3', absent: '1', late: '0', excused: '0' },
      { semester_id: 32, semester_name: 'Sem-1', subject_id: 3, subject_code: 'SUB-3', subject_name: 'Lab Three', present: '0', absent: '1', late: '0', excused: '0' },
      { semester_id: 99, semester_name: 'Old-Sem', subject_id: 2, subject_code: 'SUB-2', subject_name: 'Subject Two', present: '5', absent: '0', late: '0', excused: '0' },
    ] });
    const text = page.textContent ?? '';
    expect(page.querySelectorAll('.subject-card').length).toBe(3);
    expect(text).toContain('3 of 4 classes attended');
    expect(text).toContain('Below 75%');
    expect(text).toContain('0 of 1 class attended');
    expect(c.att(c.state().subjects[1])).toBeUndefined(); // other-semester rows are not counted
    expect(text).toContain('No records yet');
    expect(text).not.toContain('Learning progress: Not available');
    expect(page.querySelectorAll('.progress-strip').length).toBe(0);
  });

  it('shows "Attendance unavailable" when the source fails, never 0%', () => {
    const { page } = setup({ attendance: null });
    expect(page.textContent).toContain('Attendance unavailable');
    expect(page.textContent).not.toContain('0%');
  });

  it('distinguishes an unpublished timetable from an empty one and from an unavailable one', () => {
    expect(setup({ tt: { published: 0, allocations: 2 } }).page.textContent).toContain('Schedule pending');
    TestBed.resetTestingModule();
    expect(setup({ tt: { published: 0, allocations: 0 } }).page.textContent).toContain('No schedule set yet');
    TestBed.resetTestingModule();
    const failed = setup({ timetable: 'error' });
    expect(failed.page.textContent).toContain('Schedule unavailable');
    expect(failed.c.classesThisWeek()).toBeNull();
  });

  it('shows next class date, time and room when the timetable has rows', () => {
    const now = campusNow();
    const weekday = now.weekday === 0 ? 7 : now.weekday;
    const { page } = setup({ tt: { published: 1, allocations: 1 }, timetable: [{ allocation_id: 1, weekday, start_time: '23:59', end_time: '23:59', room: 'Room 12', subject_code: 'SUB-1', effective_from: null, effective_to: null }] });
    expect(page.textContent).toContain('Today · 23:59 · Room 12');
    expect(page.textContent).toContain('Classes This Week');
  });

  it('filters by search (name, code, faculty) and by type, and shows distinct empty states', () => {
    const { c, fixture, page } = setup();
    c.searchQuery.set('faculty one'); expect(c.filteredSubjects().map(s => s.code)).toEqual(['SUB-1', 'SUB-3']);
    c.searchQuery.set('sub-2'); expect(c.filteredSubjects().map(s => s.code)).toEqual(['SUB-2']);
    c.searchQuery.set(''); c.filterType.set('practical'); expect(c.filteredSubjects().map(s => s.code)).toEqual(['SUB-3']);
    c.filterType.set('elective'); expect(c.filteredSubjects().map(s => s.code)).toEqual(['SUB-3']);
    expect(c.typeOptions().map(o => o.value)).toEqual(['theory', 'practical', 'core', 'elective']);
    expect(c.shownCredits()).toBe(3);
    c.searchQuery.set('zzz'); fixture.detectChanges();
    expect(page.textContent).toContain('No subjects match');
    expect(page.textContent).toContain('of 3 this term');
  });

  it('shows a "no subjects for this term" state, separate from "no matches"', () => {
    const { page } = setup({ data: { subjects: [], summary: { subjects: 0, credits: 0, core: 0, elective: 0 } } });
    expect(page.textContent).toContain('No subjects for this term');
  });

  it('reloads the list for the chosen term, and offers only the student\'s own terms', () => {
    const t2 = { ...term, academic_year_id: 30, academic_year_name: '2025-26', semester_id: 20, semester_name: 'Sem-0', is_current: false };
    const { c, http } = setup({ data: { terms: [term, t2] } });
    expect(c.years().map(y => y.id)).toEqual([36, 30]);
    c.onYearChange({ target: { value: '30' } } as unknown as Event);
    const req = http.expectOne(r => r.url.endsWith('/student-portal/my-subjects'));
    expect(req.request.params.get('academic_year_id')).toBe('30');
    expect(req.request.params.get('semester_id')).toBe('20');
    req.flush(payload({ academic_year_id: 30, semester_id: 20, is_current_term: false, subjects: [subject({ code: 'OLD-1', name: 'Old subject' })] }));
    http.match(() => true).forEach(r => r.flush({ data: [] }));
    expect(c.state().subjects.map(s => s.code)).toEqual(['OLD-1']);
    expect(c.scheduleState()).toBe('past-term');
  });

  it('counts study materials by subject id, so two subjects sharing a name are not mixed up', () => {
    const { c } = setup({ materials: [{ subject_name: 'Same', subject_id: 1 }, { subject_name: 'Same', subject_id: 2 }, { subject_name: 'Subject One' }] });
    const [first, second] = c.state().subjects;
    expect(c.materialCount({ ...first, name: 'Same' })).toBe(1);
    expect(c.materialCount({ ...second, name: 'Same' })).toBe(1);
    // Subject One: the id 1 row plus the id-less row that can only match by name.
    expect(c.materialCount(first)).toBe(2);
  });

  it('opens the right subject content: syllabus tab, materials and assignments with the subject, and a labelled view action', () => {
    const { c, page, fixture, http } = setup({ materials: [{ subject_name: 'Subject One' }, { subject_name: 'Subject One' }],
      assignments: [{ id: 1, code: 'A1', title: 'Lists', subject_code: 'SUB-1', subject_name: 'Subject One', due_at: '2099-01-02 10:00', state: 'pending' }] });
    const router = TestBed.inject(Router);
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    expect(c.materialCount(c.state().subjects[0])).toBe(2);
    expect(c.openAssignments(c.state().subjects[0])).toBe(1);
    expect(c.nextDeadline(c.state().subjects[0])?.due).toBe('2099-01-02');
    expect(page.querySelector('.detail-arrow')?.textContent).toContain('View details');
    expect(page.querySelector('.detail-arrow')?.getAttribute('aria-label')).toContain('Subject One');
    c.openMaterials(c.state().subjects[0]);
    expect(nav).toHaveBeenCalledWith(['/student/study-materials'], { queryParams: { subjectId: c.state().subjects[0].id } });
    c.openAssignmentsPage(c.state().subjects[0]);
    expect(nav).toHaveBeenCalledWith(['/student/assignments'], { queryParams: { subject: 'Subject One' } });
    c.openSyllabus(c.state().subjects[1]);
    fixture.detectChanges();
    expect(c.activeTab()).toBe('syllabus');
    expect(c.syllabusSubject()?.code).toBe('SUB-2');
    expect(page.textContent).toContain('Syllabus not available yet');
    http.match(() => true);
  });

  it('lists published syllabus units when the curriculum has them', () => {
    const { c, fixture, page } = setup({ data: { subjects: [subject({ has_syllabus: true, syllabus: [{ title: 'Unit 1: Basics' }, 'Unit 2: Graphs'] })] } });
    c.openSyllabus(c.state().subjects[0]); fixture.detectChanges();
    expect(page.querySelectorAll('.syl-units li').length).toBe(2);
    expect(page.textContent).toContain('Unit 1: Basics');
  });

  it('keeps the top-bar year in step with the student\'s own year', () => {
    setup();
    expect(TestBed.inject(AcademicYearService).ownYearName()).toBe('2026-27');
  });

  it('shows one learning-progress state without 0% claims', () => {
    const { c, fixture, page } = setup();
    expect(page.querySelector('.kpi-text')).toBeTruthy();
    c.setTab('progress'); fixture.detectChanges();
    expect(page.textContent).toContain('Learning progress is not available yet');
    expect(page.textContent).toContain('does not mean 0% completion');
  });
});

describe('MySubjects details dialog', () => {
  it('labels the dialog, closes on Escape and returns focus to the trigger', async () => {
    const { c, fixture, page } = setup();
    const trigger = page.querySelector('.detail-arrow') as HTMLButtonElement;
    trigger.focus();
    trigger.click(); fixture.detectChanges();
    const dialog = page.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-labelledby')).toBe('subject-dialog-title');
    expect(page.querySelector('#subject-dialog-title')?.textContent).toContain(c.state().subjects[0].name);
    await new Promise(r => setTimeout(r));
    expect(document.activeElement?.id).toBe('subject-dialog-close');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); fixture.detectChanges();
    expect(page.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('MySubjects list view table', () => {
  it('renders one semantic table whose header and rows share the same 5 columns', () => {
    const { c, fixture, page } = setup({ data: { subjects: [subject(), subject({ id: 2, code: 'SUB-2', name: 'Subject Two', course_subject_id: 2 })] } });
    c.setViewMode('list'); fixture.detectChanges();
    const table = page.querySelector('.table-scroll > table.subjects-table')!;
    expect(table).toBeTruthy();
    expect(table.querySelectorAll('thead th[scope="col"]').length).toBe(5);
    const rows = table.querySelectorAll('tbody tr');
    expect(rows.length).toBe(2);
    rows.forEach(r => expect(r.children.length).toBe(5));
    expect(rows[0].querySelector('th[scope="row"]')?.textContent).toContain('Subject One');
    expect(rows[0].querySelector('.row-view')?.getAttribute('aria-label')).toContain('Subject One');
    expect(page.querySelector('.table-scroll .table-foot')).toBeNull();
    expect(page.querySelector('.table-foot')?.textContent).toContain('Showing 2 subjects');
  });
});
