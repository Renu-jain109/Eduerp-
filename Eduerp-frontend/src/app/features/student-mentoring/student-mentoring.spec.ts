import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { StudentMentoring } from './student-mentoring';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { MentoringCase, MentoringOptions } from '../../core/models/student-mentoring.model';

/** Every request goes through HttpTestingController, so no test can reach a backend or a database. */
const OPTIONS: MentoringOptions = {
  departments: [{ id: 3, name: 'Computer Science' }, { id: 4, name: 'Business Administration' }],
  programs: [{ id: 11, name: 'B.Tech CSE', department_id: 3 }, { id: 12, name: 'BBA', department_id: 4 }],
  academic_years: [{ id: 9, name: '2025-2026', is_current: false }, { id: 8, name: '2026-2027', is_current: true }, { id: 36, name: 'DEMO-AY-2026-27', is_current: false }],
  mentors: [{ id: 3, name: 'Dr. Rohan Mehta', faculty_code: 'FAC-1', department_id: 3 }, { id: 4, name: 'Prof. Neha Iyer', faculty_code: 'FAC-2', department_id: 4 }],
  categories: ['academic', 'attendance', 'personal', 'career', 'financial', 'other'],
};
const kase = (id: number, patch: Partial<MentoringCase> = {}): MentoringCase => ({
  id, code: `MC-${1000 + id}`, student_id: id, enrollment_id: `ENR${id}`, student_name: `Student ${id}`, course_id: 11, course_name: 'B.Tech CSE', department_id: 3,
  department_name: 'Computer Science', semester_name: 'Semester 5', mentor_id: 3, faculty_code: 'FAC-1', mentor_name: 'Dr. Rohan Mehta', academic_year_id: 8,
  academic_year_name: '2026-2027', category: 'academic', title: `Concern ${id}`, description: null, status: 'active', effective_status: 'active', opened_on: '2026-08-01',
  next_follow_up: '2026-12-30', resolved_on: null, resolution_note: null, session_count: 0, open_plans: 0, ...patch,
});
const page = <T>(data: T[], total = data.length, p = 1) => ({ success: true, data, pagination: { page: p, limit: 10, total, totalPages: Math.max(1, Math.ceil(total / 10)) } });
const SUMMARY = { success: true, data: { total: 36, active_mentors: 18, follow_ups_due: 7, resolved: 21 } };
const iso = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

describe('StudentMentoring (API driven)', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<StudentMentoring>;
  let c: StudentMentoring;
  const el = () => fixture.nativeElement as HTMLElement;
  const url = (suffix: string) => (r: { url: string }) => r.url.endsWith(`/student-mentoring${suffix}`);
  const get = (suffix = '') => http.expectOne(r => r.method === 'GET' && url(suffix)(r));
  const reload = (rows: MentoringCase[] = [], total = rows.length) => { get('/summary').flush(SUMMARY); get().flush(page(rows, total)); fixture.detectChanges(); };

  function boot(opts: { rows?: MentoringCase[]; total?: number; global?: number | null } = {}) {
    if (opts.global !== undefined) TestBed.inject(AcademicYearService).viewingYearId.set(opts.global);
    fixture = TestBed.createComponent(StudentMentoring);
    c = fixture.componentInstance;
    fixture.detectChanges();
    get('/options').flush({ success: true, data: OPTIONS });
    reload(opts.rows ?? [], opts.total);
  }
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 10));
  const err = (req: TestRequest, status: number, message?: string) => req.flush(message ? { success: false, message } : {}, { status, statusText: 'err' });

  beforeEach(async () => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    await TestBed.configureTestingModule({ imports: [StudentMentoring], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { vi.useRealTimers(); http.verify(); });

  describe('loading and display', () => {
    it('loads options, summary and the first page, and shows API numbers in the cards', () => {
      boot({ rows: [kase(1)], total: 36 });
      expect(el().querySelector('.stats')?.textContent).toMatch(/36[\s\S]*18[\s\S]*7[\s\S]*21/);
      expect(c.rangeText()).toBe('Showing 1 – 10 of 36 cases');
    });

    it('starts empty when the database has no cases', () => {
      boot();
      expect(c.rows()).toEqual([]);
      expect(el().textContent).toContain('No mentoring cases yet');
    });

    it('requests page 1 of 10 for the default academic year with credentials', () => {
      fixture = TestBed.createComponent(StudentMentoring);
      fixture.detectChanges();
      get('/options').flush({ success: true, data: OPTIONS });
      const summary = get('/summary'), list = get();
      expect(list.request.params.get('academic_year_id')).toBe('8');
      expect(list.request.params.get('page')).toBe('1');
      expect(list.request.params.get('limit')).toBe('10');
      expect(list.request.withCredentials).toBe(true);
      expect(summary.request.params.get('academic_year_id')).toBe('8');
      summary.flush(SUMMARY); list.flush(page([]));
    });

    it('prefers the header academic year', () => {
      boot({ global: 36 });
      expect(c.yearId()).toBe(36);
    });

    it('renders student, enrollment id, mentor, follow-up and status', () => {
      boot({ rows: [kase(1, { effective_status: 'follow_up_due' })] });
      const row = el().querySelector('tbody tr') as HTMLElement;
      expect(row.textContent).toContain('Student 1');
      expect(row.textContent).toContain('B.Tech CSE • Semester 5');
      expect(row.querySelector('.id-chip')?.textContent?.trim()).toBe('ENR1');
      expect(row.textContent).toContain('Dr. Rohan Mehta');
      expect(row.textContent).toContain('30 Dec 2026');
      expect(row.querySelector('.status.st-follow_up_due')?.textContent).toContain('Follow-up Due');
    });

    it('shows a dash when there is no follow-up date', () => {
      boot({ rows: [kase(1, { next_follow_up: null, effective_status: 'resolved', status: 'resolved' })] });
      expect(c.fmtDate(null)).toBe('—');
      expect(el().querySelector('tbody tr .dur')?.textContent).toContain('—');
    });

    it('disables edit and session buttons for a resolved case', () => {
      boot({ rows: [kase(1, { status: 'resolved', effective_status: 'resolved' })] });
      expect(el().querySelector<HTMLButtonElement>('[aria-label="Edit MC-1001"]')!.disabled).toBe(true);
      expect(el().querySelector<HTMLButtonElement>('[aria-label="Record session for MC-1001"]')!.disabled).toBe(true);
    });
  });

  describe('filters, sorting and paging', () => {
    it('sends department, program and status filters and returns to page 1', () => {
      boot({ rows: [kase(1)], total: 36 });
      c.go(3); get().flush(page([], 36, 3));
      c.setDepartment('3');
      let req = get();
      expect(req.request.params.get('department_id')).toBe('3');
      expect(req.request.params.get('page')).toBe('1');
      req.flush(page([]));
      c.setProgram('11'); get().flush(page([]));
      c.setStatus('follow_up_due');
      req = get();
      expect(req.request.params.get('course_id')).toBe('11');
      expect(req.request.params.get('status')).toBe('follow_up_due');
      req.flush(page([]));
    });

    it('lists only programs of the chosen department and drops a program that no longer fits', () => {
      boot();
      c.setDepartment('3'); get().flush(page([]));
      expect(c.programsForDepartment().map(p => p.id)).toEqual([11]);
      c.setProgram('11'); get().flush(page([]));
      c.setDepartment('4');
      expect(c.programId()).toBe('');
      get().flush(page([]));
    });

    it('searches only when the Search button or Enter submits the form', () => {
      boot();
      c.searchText.set('ENR2024');
      http.expectNone(r => r.method === 'GET' && url('')(r));
      el().querySelector<HTMLFormElement>('form.toolbar')!.dispatchEvent(new Event('submit'));
      const req = get();
      expect(req.request.params.get('search')).toBe('ENR2024');
      req.flush(page([]));
    });

    it('toggles sorting on a header', () => {
      boot();
      c.toggleSort('student');
      let req = get();
      expect([req.request.params.get('sortBy'), req.request.params.get('sortOrder')]).toEqual(['student', 'asc']);
      req.flush(page([]));
      c.toggleSort('student');
      req = get();
      expect(req.request.params.get('sortOrder')).toBe('desc');
      req.flush(page([]));
    });

    it('changing the academic year reloads summary and list', () => {
      boot();
      c.setYear('36');
      const summary = get('/summary'), list = get();
      expect(summary.request.params.get('academic_year_id')).toBe('36');
      expect(list.request.params.get('academic_year_id')).toBe('36');
      summary.flush(SUMMARY); list.flush(page([]));
    });

    it('Clear Filters resets everything to the default year', () => {
      boot();
      c.setYear('36'); reload();
      c.searchText.set('x'); c.search.set('x'); c.departmentId.set('3'); c.status.set('resolved');
      c.clear();
      expect(c.yearId()).toBe(8);
      expect([c.search(), c.searchText(), c.departmentId(), c.status()]).toEqual(['', '', '', '']);
      reload();
    });

    it('pages stay inside the valid range', () => {
      boot({ rows: [kase(1)], total: 36 });
      expect(c.pageNumbers()).toEqual([1, 2, 3, 4]);
      c.go(99);
      const req = get();
      expect(req.request.params.get('page')).toBe('4');
      req.flush(page([kase(1)], 36, 4));
    });

    it('returns to the last valid page when the current page becomes empty', () => {
      boot({ rows: [kase(1)], total: 36 });
      c.go(4); get().flush(page([kase(1)], 36, 4));
      c.go(4);
      get().flush(page([], 12, 4));
      const retry = get();
      expect(retry.request.params.get('page')).toBe('2');
      retry.flush(page([kase(2)], 12, 2));
    });
  });

  describe('opening a case', () => {
    const fill = () => c.caseForm.patchValue({ student_id: '5', mentor_id: '3', category: 'attendance', title: '  Missing classes ', description: ' Notes ', next_follow_up: iso(7) });

    it('loads eligible students when the dialog opens and searches with a delay', () => {
      boot();
      vi.useFakeTimers();
      c.openCase();
      vi.advanceTimersByTime(1);
      get('/students').flush({ success: true, data: [] });
      c.findStudents('aan');
      vi.advanceTimersByTime(299);
      http.expectNone(r => r.method === 'GET' && url('/students')(r));
      vi.advanceTimersByTime(2);
      const req = get('/students');
      expect(req.request.params.get('search')).toBe('aan');
      req.flush({ success: true, data: [] });
    });

    it('preselects the allocated mentor and the student year when a student is picked', async () => {
      boot();
      c.openCase();
      c.studentChoices.set([{ id: 5, enrollment_id: 'ENR5', name: 'Aanya', course_name: 'B.Tech', semester_name: 'S5', department_id: 3, academic_year_id: 36, allocated_mentor_id: 4 }]);
      c.onStudentPicked('5');
      expect(c.caseForm.controls.mentor_id.value).toBe('4');
      expect(c.caseForm.controls.academic_year_id.value).toBe('36');
      await settle(); get('/students').flush({ success: true, data: [] });
    });

    it('validates before calling the API', async () => {
      boot();
      c.openCase();
      await settle(); get('/students').flush({ success: true, data: [] });
      c.saveCase();
      expect(c.formError()).toBe('Select a student.');
      fill();
      c.caseForm.patchValue({ next_follow_up: iso(-2) });
      c.saveCase();
      expect(c.formError()).toBe('The first follow-up date cannot be in the past.');
      http.expectNone(r => r.method === 'POST');
    });

    it('posts the mapped payload, then reloads and toasts', async () => {
      boot();
      c.openCase();
      await settle(); get('/students').flush({ success: true, data: [] });
      fill();
      c.saveCase();
      const post = http.expectOne(r => r.method === 'POST' && url('')(r));
      expect(post.request.withCredentials).toBe(true);
      expect(post.request.body).toEqual({ mentor_id: 3, category: 'attendance', title: 'Missing classes', description: 'Notes', next_follow_up: iso(7), student_id: 5, academic_year_id: 8 });
      post.flush({ success: true, data: kase(7) });
      reload([kase(7)]);
      expect(c.saving()).toBe(false);
    });

    it('shows the server message when the student already has an open case', async () => {
      boot();
      c.openCase();
      await settle(); get('/students').flush({ success: true, data: [] });
      fill();
      c.saveCase();
      err(http.expectOne(r => r.method === 'POST'), 409, 'This student already has an open mentoring case.');
      expect(c.formError()).toBe('This student already has an open mentoring case.');
      expect(c.saving()).toBe(false);
    });

    it('edits through PATCH without sending the student', () => {
      boot({ rows: [kase(4)] });
      c.openCase(c.rows()[0]);
      c.caseForm.patchValue({ title: 'Renamed' });
      c.saveCase();
      const patch = http.expectOne(r => r.method === 'PATCH' && url('/4')(r));
      expect(patch.request.body.title).toBe('Renamed');
      expect(patch.request.body.student_id).toBeUndefined();
      patch.flush({ success: true, data: kase(4, { title: 'Renamed' }) });
      reload([kase(4)]);
    });
  });

  describe('sessions', () => {
    const open = [kase(1), kase(2)];
    const openSession = () => { c.openSession(); get().flush(page(open)); };

    it('loads open cases for the picker with the open filter', () => {
      boot();
      c.openSession();
      const req = get();
      expect(req.request.params.get('status')).toBe('open');
      req.flush(page(open));
      expect(c.openCases().length).toBe(2);
    });

    it('defaults the date to today and posts the session', () => {
      boot();
      openSession();
      expect(c.sessionForm.controls.session_date.value).toBe(iso(0));
      c.sessionForm.patchValue({ case_id: '1', mode: 'online', duration_minutes: '30', summary: ' Talked ', next_follow_up: iso(14) });
      c.saveSession();
      const post = http.expectOne(r => r.method === 'POST' && url('/sessions')(r));
      expect(post.request.body).toEqual({ case_id: 1, session_date: iso(0), session_time: null, mode: 'online', duration_minutes: 30, summary: 'Talked', status: 'completed', next_follow_up: iso(14) });
      post.flush({ success: true, data: { case_id: 1, student_name: 'Student 1' } });
      reload([kase(1)]);
    });

    it('blocks a future session marked completed before calling the API', () => {
      boot();
      openSession();
      c.sessionForm.patchValue({ case_id: '1', session_date: iso(3) });
      c.saveSession();
      expect(c.formError()).toContain('future session');
      http.expectNone(r => r.method === 'POST');
    });

    it('shows the server message when the session cannot be saved', () => {
      boot();
      openSession();
      c.sessionForm.patchValue({ case_id: '1' });
      c.saveSession();
      err(http.expectOne(r => r.method === 'POST'), 409, 'Sessions can only be added to an active case.');
      expect(c.formError()).toBe('Sessions can only be added to an active case.');
    });

    it('loads the sessions tab and completes a scheduled session', () => {
      boot();
      c.setTab('sessions');
      const s = { id: 3, case_id: 1, case_code: 'MC-1001', student_name: 'Student 1', enrollment_id: 'ENR1', mentor_name: 'Dr. Rohan Mehta', session_date: iso(1), session_time: '10:00', mode: 'online' as const, duration_minutes: 30, summary: 'Plan', status: 'scheduled' as const };
      const req = get('/sessions');
      expect(req.request.params.get('academic_year_id')).toBe('8');
      req.flush(page([s]));
      fixture.detectChanges();
      expect(el().textContent).toContain('Online');
      c.setSessionState(s, 'completed');
      const patch = http.expectOne(r => r.method === 'PATCH' && url('/sessions/3')(r));
      expect(patch.request.body).toEqual({ status: 'completed' });
      patch.flush({ success: true, data: s });
      get('/sessions').flush(page([]));
      get('/summary').flush(SUMMARY);
    });
  });

  describe('action plans', () => {
    it('adds an action to the chosen case', () => {
      boot();
      c.openPlan();
      get().flush(page([kase(1)]));
      c.planForm.patchValue({ case_id: '1', title: ' Weekly study plan ', due_date: iso(10) });
      c.savePlan();
      const post = http.expectOne(r => r.method === 'POST' && url('/plans')(r));
      expect(post.request.body).toEqual({ case_id: 1, title: 'Weekly study plan', details: null, due_date: iso(10) });
      post.flush({ success: true, data: { case_id: 1 } });
      reload([kase(1)]);
    });

    it('validates the action form', () => {
      boot();
      c.openPlan(); get().flush(page([kase(1)]));
      c.savePlan();
      expect(c.formError()).toBe('Please correct the highlighted fields.');
      http.expectNone(r => r.method === 'POST');
    });

    it('lists actions with the status filter and marks one done', () => {
      boot();
      c.setTab('plans');
      const p = { id: 7, case_id: 1, case_code: 'MC-1001', student_name: 'Student 1', enrollment_id: 'ENR1', mentor_name: 'M', title: 'Study plan', details: null, due_date: iso(-1), status: 'open' as const, completed_at: null, overdue: true };
      get('/plans').flush(page([p]));
      fixture.detectChanges();
      expect(el().querySelector('.status.st-follow_up_due')?.textContent).toContain('Overdue');
      c.setPlanStatus('overdue');
      expect(get('/plans').request.params.get('status')).toBe('overdue');
      c.setPlanState(p, 'done');
      const patch = http.expectOne(r => r.method === 'PATCH' && url('/plans/7')(r));
      expect(patch.request.body).toEqual({ status: 'done' });
      patch.flush({ success: true, data: p });
      get('/plans').flush(page([]));
      get('/summary').flush(SUMMARY);
    });
  });

  describe('viewing and changing status', () => {
    const detail = { ...kase(4), sessions: [], plans: [] };

    it('loads the case detail', () => {
      boot({ rows: [kase(4)] });
      c.openView(c.rows()[0]);
      get('/4').flush({ success: true, data: detail });
      fixture.detectChanges();
      expect(c.detail()?.id).toBe(4);
      expect(el().querySelector('#sm-view-title')?.textContent).toContain('Student 4');
    });

    it.each([['resolve', 'resolved'], ['close', 'closed'], ['reopen', 'reopened']] as const)('%s calls its endpoint, sends the note and reloads', (action, word) => {
      boot({ rows: [kase(4)] });
      c.askConfirm(c.rows()[0], action);
      c.confirmNote.set(' Done well ');
      c.runConfirm();
      const req = http.expectOne(r => r.method === 'POST' && url(`/4/${action}`)(r));
      expect(req.request.body).toEqual(action === 'reopen' ? {} : { note: 'Done well' });
      req.flush({ success: true, data: kase(4) });
      reload([kase(4)]);
      expect(word).toBeTruthy();
    });

    it('shows the server message when a change is refused', () => {
      boot({ rows: [kase(4)] });
      c.askConfirm(c.rows()[0], 'resolve');
      c.runConfirm();
      err(http.expectOne(r => r.method === 'POST' && url('/4/resolve')(r)), 409, 'Only an active case can be resolved.');
      expect(c.formError()).toBe('Only an active case can be resolved.');
    });
  });

  describe('reports and activity', () => {
    it('loads reports for the selected year and draws the bars', () => {
      boot();
      c.setTab('reports');
      const req = get('/reports');
      expect(req.request.params.get('academic_year_id')).toBe('8');
      req.flush({ success: true, data: {
        statuses: { active: 3, follow_up_due: 1, resolved: 2, closed: 0 },
        by_department: [{ name: 'Computer Science', total: 4, active: 3, resolved: 1 }],
        by_category: [{ category: 'academic', total: 4 }],
        mentor_load: [{ mentor_id: 3, name: 'Dr. Rohan Mehta', faculty_code: 'FAC-1', total: 2, active: 2 }],
        sessions: { total: 5, completed: 3, scheduled: 1, cancelled: 1, last_30_days: 2 },
        plans: { open: 2, done: 1, overdue: 1 },
      } });
      fixture.detectChanges();
      expect(el().textContent).toContain('Cases by department');
      expect(el().querySelectorAll('.bar-row').length).toBe(2);
      expect(c.barWidth(4)).toBe(100);
    });

    it('loads the activity log and filters by action', () => {
      boot();
      c.setTab('activity');
      get('/activity').flush(page([{ id: 1, case_id: 4, case_code: 'MC-1004', title: 'Concern', action: 'case_opened', description: 'Opened.', performer_name: 'Renu Jain', created_at: '2026-12-11T10:00:00Z', student_name: 'Student 4', enrollment_id: 'ENR4' }]));
      fixture.detectChanges();
      expect(el().querySelector('.feed')?.textContent).toContain('Case Opened');
      c.setEventAction('resolved');
      const req = get('/activity');
      expect(req.request.params.get('action')).toBe('resolved');
      req.flush(page([]));
    });

    it('does not load other tabs until they are opened', () => {
      boot();
      http.expectNone(r => url('/sessions')(r) || url('/plans')(r) || url('/reports')(r) || url('/activity')(r));
    });
  });

  describe('exporting', () => {
    it('downloads a CSV of the current filters and neutralises spreadsheet formulas', async () => {
      boot();
      let blob: Blob | undefined;
      vi.spyOn(URL, 'createObjectURL').mockImplementation(b => { blob = b as Blob; return 'blob:test'; });
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      c.setStatus('resolved'); get().flush(page([]));
      c.exportCsv();
      const req = http.expectOne(r => r.method === 'GET' && url('/export')(r));
      expect(req.request.params.get('status')).toBe('resolved');
      req.flush(page([kase(1, { title: '=HYPERLINK("x")', student_name: 'A "Quoted" Name' })]));
      expect(click).toHaveBeenCalled();
      const text = await new Promise<string>(resolve => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result)); fr.readAsText(blob!); });
      expect(text).toContain(`"'=HYPERLINK(""x"")"`);
      expect(text).toContain('"A ""Quoted"" Name"');
    });
  });

  describe('API errors', () => {
    it('shows the server message with Retry when the list fails', () => {
      fixture = TestBed.createComponent(StudentMentoring);
      fixture.detectChanges();
      get('/options').flush({ success: true, data: OPTIONS });
      get('/summary').flush(SUMMARY);
      err(get(), 500, 'Database is busy.');
      fixture.detectChanges();
      expect(el().querySelector('[role="alert"]')?.textContent).toContain('Database is busy.');
      (el().querySelector('[role="alert"] button') as HTMLButtonElement).click();
      reload([kase(1)]);
      expect(el().querySelector('[role="alert"]')).toBeNull();
    });

    it.each([[0, 'Cannot reach the server. Check your connection and try again.'], [403, 'You do not have access to this page. Please sign in again with an admin account.']])('explains status %i', (status, message) => {
      fixture = TestBed.createComponent(StudentMentoring);
      c = fixture.componentInstance;
      fixture.detectChanges();
      get('/options').flush({ success: true, data: OPTIONS });
      get('/summary').flush(SUMMARY);
      const req = get();
      status === 0 ? req.error(new ProgressEvent('error'), { status: 0 }) : err(req, status);
      expect(c.error()).toBe(message);
    });

    it('explains a missing migration (503) with the server message', () => {
      fixture = TestBed.createComponent(StudentMentoring);
      c = fixture.componentInstance;
      fixture.detectChanges();
      get('/options').flush({ success: true, data: OPTIONS });
      get('/summary').flush({ success: false, message: 'x' }, { status: 503, statusText: 'x' });
      err(get(), 503, 'Student mentoring setup is pending. Run the 127_student_mentoring migration.');
      expect(c.error()).toContain('127_student_mentoring');
    });

    it('still loads the page when the options request fails', () => {
      fixture = TestBed.createComponent(StudentMentoring);
      c = fixture.componentInstance;
      fixture.detectChanges();
      err(get('/options'), 500, 'Options unavailable.');
      reload([]);
      expect(c.options()).toBeNull();
      expect(c.yearId()).toBeNull();
    });
  });
});
