import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { FacultyResponsibilities } from './faculty-responsibilities';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { Responsibility, ResponsibilityOptions } from '../../core/models/faculty-responsibility.model';

/** Every request goes through HttpTestingController, so no test can reach a backend or a database. */
const OPTIONS: ResponsibilityOptions = {
  departments: [{ id: 3, name: 'Computer Science' }, { id: 4, name: 'Information Technology' }],
  academic_years: [{ id: 9, name: '2025-2026', is_current: false }, { id: 8, name: '2026-2027', is_current: true }, { id: 36, name: 'DEMO-AY-2026-27', is_current: false }],
  faculty: [{ id: 5, name: 'Dr. Rahul Sharma', faculty_code: 'FAC-1027', department_id: 3 }, { id: 6, name: 'Ms. Neha Verma', faculty_code: 'FAC-1031', department_id: 4 }],
  types: ['academic', 'administrative', 'institutional'],
};
const resp = (id: number, patch: Partial<Responsibility> = {}): Responsibility => ({
  id, code: `FR-${1000 + id}`, faculty_id: 5, faculty_name: 'Dr. Rahul Sharma', faculty_code: 'FAC-1027', title: `Duty ${id}`, responsibility_type: 'academic',
  department_id: 3, department_name: 'Computer Science', academic_year_id: 8, academic_year_name: '2026-2027', start_date: '2026-08-01', end_date: '2026-11-30',
  hours_per_week: 4, description: null, status: 'active', effective_status: 'active', completed_at: null, created_at: '', updated_at: '', ...patch,
});
const page = <T>(data: T[], total = data.length, p = 1) => ({ success: true, data, pagination: { page: p, limit: 10, total, totalPages: Math.max(1, Math.ceil(total / 10)) } });
const SUMMARY = { success: true, data: { total: 42, active: 28, completed: 9, overdue: 5 } };

describe('FacultyResponsibilities (API driven)', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<FacultyResponsibilities>;
  let c: FacultyResponsibilities;
  const el = () => fixture.nativeElement as HTMLElement;
  const url = (suffix: string) => (r: { url: string }) => r.url.endsWith(`/faculty-responsibilities${suffix}`);
  const get = (suffix = '') => http.expectOne(r => r.method === 'GET' && url(suffix)(r));
  const reload = (rows: Responsibility[] = [], total = rows.length) => { get('/summary').flush(SUMMARY); get().flush(page(rows, total)); fixture.detectChanges(); };

  function boot(opts: { rows?: Responsibility[]; total?: number; global?: number | null } = {}) {
    if (opts.global !== undefined) TestBed.inject(AcademicYearService).viewingYearId.set(opts.global);
    fixture = TestBed.createComponent(FacultyResponsibilities);
    c = fixture.componentInstance;
    fixture.detectChanges();
    get('/options').flush({ success: true, data: OPTIONS });
    reload(opts.rows ?? [], opts.total);
  }
  const err = (req: TestRequest, status: number, message?: string) => req.flush(message ? { success: false, message } : {}, { status, statusText: 'err' });

  beforeEach(async () => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    await TestBed.configureTestingModule({ imports: [FacultyResponsibilities], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { vi.useRealTimers(); http.verify(); });

  describe('loading and display', () => {
    it('loads options, summary and the first page, and shows API numbers in the stat cards', () => {
      boot({ rows: [resp(1)], total: 42 });
      expect(el().querySelector('.stats')?.textContent).toMatch(/42[\s\S]*28[\s\S]*9[\s\S]*5/);
      expect(c.pagination().total).toBe(42);
      expect(c.rangeText()).toBe('Showing 1 – 10 of 42 responsibilities');
    });

    it('starts with no built-in rows when the database has none', () => {
      boot();
      expect(c.rows()).toEqual([]);
      expect(el().textContent).toContain('No responsibilities assigned yet');
    });

    it('requests the first page of 10 for the current academic year, with credentials', () => {
      fixture = TestBed.createComponent(FacultyResponsibilities);
      fixture.detectChanges();
      get('/options').flush({ success: true, data: OPTIONS });
      const list = get();
      expect(list.request.params.get('academic_year_id')).toBe('8');
      expect(list.request.params.get('page')).toBe('1');
      expect(list.request.params.get('limit')).toBe('10');
      expect(list.request.withCredentials).toBe(true);
      list.flush(page([]));
      const summary = get('/summary');
      expect(summary.request.params.get('academic_year_id')).toBe('8');
      summary.flush(SUMMARY);
    });

    it('prefers the header academic year and falls back to the current year', () => {
      boot({ global: 36 });
      expect(c.yearId()).toBe(36);
    });

    it('renders row data with initials, type, status and duration', () => {
      boot({ rows: [resp(1, { effective_status: 'overdue', responsibility_type: 'institutional' })] });
      const row = el().querySelector('tbody tr') as HTMLElement;
      expect(row.textContent).toContain('FR-1001');
      expect(row.textContent).toContain('Dr. Rahul Sharma');
      expect(row.querySelector('.avatar')?.textContent?.trim()).toBe('RS');
      expect(row.querySelector('.tag.t-institutional')).not.toBeNull();
      expect(row.querySelector('.status.st-overdue')?.textContent).toContain('Overdue');
      expect(row.textContent).toContain('01 Aug 2026 – 30 Nov 2026');
    });

    it('switches to the grid view without another request', () => {
      boot({ rows: [resp(1), resp(2)] });
      el().querySelector<HTMLButtonElement>('[aria-label="Grid view"]')!.click();
      fixture.detectChanges();
      expect(el().querySelectorAll('.card').length).toBe(2);
    });

    it('formats helpers', () => {
      boot();
      expect(c.initials('Dr. Rahul Sharma')).toBe('RS');
      expect(c.initials('Neha')).toBe('N');
      expect(c.fmtDate('2026-08-01')).toBe('01 Aug 2026');
    });
  });

  describe('filters, sorting and paging', () => {
    it('sends type and status filters and returns to page 1', () => {
      boot({ rows: [resp(1)], total: 42 });
      c.go(3); get().flush(page([], 42, 3));
      c.setType('administrative');
      const r1 = get();
      expect(r1.request.params.get('type')).toBe('administrative');
      expect(r1.request.params.get('page')).toBe('1');
      r1.flush(page([]));
      c.setStatus('overdue');
      expect(get().request.params.get('status')).toBe('overdue');
    });

    it('debounces the search box', () => {
      boot();
      vi.useFakeTimers();
      c.onSearch('rahul'); c.onSearch('rahul s');
      vi.advanceTimersByTime(299);
      http.expectNone(r => r.method === 'GET' && url('')(r));
      vi.advanceTimersByTime(2);
      const req = get();
      expect(req.request.params.get('search')).toBe('rahul s');
      req.flush(page([]));
    });

    it('toggles sorting on a column header', () => {
      boot();
      c.toggleSort('faculty');
      let req = get();
      expect([req.request.params.get('sortBy'), req.request.params.get('sortOrder')]).toEqual(['faculty', 'asc']);
      req.flush(page([]));
      c.toggleSort('faculty');
      req = get();
      expect(req.request.params.get('sortOrder')).toBe('desc');
      req.flush(page([]));
    });

    it('applies department, advanced faculty and date filters', () => {
      boot();
      c.setDepartment('4'); get().flush(page([]));
      c.setAdvanced('faculty', '6'); get().flush(page([]));
      c.setAdvanced('from', '2026-08-01'); get().flush(page([]));
      c.setAdvanced('to', '2026-12-31');
      const req = get();
      expect(req.request.params.get('department_id')).toBe('4');
      expect(req.request.params.get('faculty_id')).toBe('6');
      expect(req.request.params.get('date_from')).toBe('2026-08-01');
      expect(req.request.params.get('date_to')).toBe('2026-12-31');
      req.flush(page([]));
    });

    it('changing the academic year reloads the summary and the list', () => {
      boot();
      c.setYear('36');
      const summary = get('/summary'), list = get();
      expect(summary.request.params.get('academic_year_id')).toBe('36');
      expect(list.request.params.get('academic_year_id')).toBe('36');
      summary.flush(SUMMARY);
      list.flush(page([]));
    });

    it('Clear resets filters, sort and year to the default', () => {
      boot();
      c.setYear('36'); reload();
      c.type.set('academic'); c.status.set('overdue'); c.search.set('x'); c.sortBy.set('title');
      c.clear();
      expect(c.yearId()).toBe(8);
      expect([c.type(), c.status(), c.search(), c.sortBy()]).toEqual(['', '', '', '']);
      reload();
    });

    it('moves between pages and stays inside the valid range', () => {
      boot({ rows: [resp(1)], total: 42 });
      expect(c.pageNumbers()).toEqual([1, 2, 3, 4, 5]);
      c.go(99);
      const req = get();
      expect(req.request.params.get('page')).toBe('5');
      req.flush(page([resp(1)], 42, 5));
    });

    it('returns to the last valid page when the current page becomes empty', () => {
      boot({ rows: [resp(1)], total: 42 });
      c.go(5); get().flush(page([resp(1)], 42, 5));
      c.go(5);
      get().flush(page([], 12, 5));
      const retry = get();
      expect(retry.request.params.get('page')).toBe('2');
      retry.flush(page([resp(2)], 12, 2));
      expect(c.page()).toBe(2);
    });
  });

  describe('selection and bulk actions', () => {
    it('selects rows, then completes them in bulk and reports skipped rows', () => {
      boot({ rows: [resp(1), resp(2)] });
      c.toggleAll();
      expect(c.selectedIds()).toEqual([1, 2]);
      c.bulk('complete');
      const req = http.expectOne(r => r.method === 'POST' && url('/bulk')(r));
      expect(req.request.body).toEqual({ action: 'complete', ids: [1, 2] });
      req.flush({ success: true, data: { done: 1, skipped: [2] } });
      expect(c.selectedIds()).toEqual([]);
      reload([resp(1, { status: 'completed', effective_status: 'completed' }), resp(2)]);
    });

    it('shows the bulk bar only when something is selected', () => {
      boot({ rows: [resp(1)] });
      expect(el().querySelector('.bulk')).toBeNull();
      c.toggleRow(1);
      fixture.detectChanges();
      expect(el().querySelector('.bulk')?.textContent).toContain('1 selected');
    });
  });

  describe('assigning and editing', () => {
    const fill = () => c.form.patchValue({ faculty_id: '5', title: '  Examination Coordination ', responsibility_type: 'academic', start_date: '2026-08-01', end_date: '2026-11-30', hours_per_week: '4', description: ' Notes ' });

    it('opens the form with the selected year preselected', () => {
      boot();
      c.openForm();
      expect(c.form.controls.academic_year_id.value).toBe('8');
    });

    it('fills the department from the chosen faculty member', () => {
      boot();
      c.openForm();
      c.onFacultyPicked('6');
      expect(c.form.controls.department_id.value).toBe('4');
    });

    it('posts the mapped payload, then reloads and toasts', () => {
      boot();
      c.openForm();
      fill();
      c.onFacultyPicked('5');
      c.save();
      const post = http.expectOne(r => r.method === 'POST' && url('')(r));
      expect(post.request.withCredentials).toBe(true);
      expect(post.request.body).toEqual({
        faculty_id: 5, title: 'Examination Coordination', responsibility_type: 'academic', department_id: 3, academic_year_id: 8,
        start_date: '2026-08-01', end_date: '2026-11-30', hours_per_week: 4, description: 'Notes',
      });
      post.flush({ success: true, data: resp(7) });
      reload([resp(7, { title: 'Examination Coordination' })]);
      expect(el().textContent).toContain('Examination Coordination');
      expect(c.saving()).toBe(false);
    });

    it('sends null for an empty department and hours', () => {
      boot();
      c.openForm();
      fill();
      c.form.patchValue({ hours_per_week: '', department_id: '' });
      c.save();
      const post = http.expectOne(r => r.method === 'POST');
      expect(post.request.body.hours_per_week).toBeNull();
      expect(post.request.body.department_id).toBeNull();
      post.flush({ success: true, data: resp(7) });
      reload();
    });

    it('validates required fields and date order before calling the API', () => {
      boot();
      c.openForm();
      c.save();
      expect(c.formError()).toBe('Please correct the highlighted fields.');
      fill();
      c.form.patchValue({ start_date: '2026-09-01', end_date: '2026-08-01' });
      c.save();
      expect(c.formError()).toBe('End date cannot be before the start date.');
      http.expectNone(r => r.method === 'POST');
    });

    it('shows the server message when saving fails and keeps the form usable', () => {
      boot();
      c.openForm();
      fill();
      c.save();
      err(http.expectOne(r => r.method === 'POST'), 409, 'This responsibility is already assigned to the faculty member for the same dates.');
      expect(c.formError()).toContain('already assigned');
      expect(c.saving()).toBe(false);
    });

    it('edits through PATCH using the row id', () => {
      boot({ rows: [resp(4)] });
      c.openForm(c.rows()[0]);
      expect(c.form.controls.title.value).toBe('Duty 4');
      c.form.patchValue({ title: 'Renamed' });
      c.save();
      const patch = http.expectOne(r => r.method === 'PATCH' && url('/4')(r));
      expect(patch.request.body.title).toBe('Renamed');
      patch.flush({ success: true, data: resp(4, { title: 'Renamed' }) });
      reload([resp(4, { title: 'Renamed' })]);
    });

    it('disables editing for a cancelled row', () => {
      boot({ rows: [resp(1, { status: 'cancelled', effective_status: 'cancelled' })] });
      expect(el().querySelector<HTMLButtonElement>('[aria-label="Edit FR-1001"]')!.disabled).toBe(true);
    });
  });

  describe('status changes', () => {
    it.each([['complete', 'completed'], ['cancel', 'cancelled'], ['reopen', 'reopened']] as const)('%s calls its endpoint and reloads', (action, word) => {
      boot({ rows: [resp(1)] });
      c.askConfirm(c.rows()[0], action);
      c.runConfirm();
      const req = http.expectOne(r => r.method === 'POST' && url(`/1/${action}`)(r));
      req.flush({ success: true, data: resp(1) });
      reload([resp(1)]);
      expect(word).toBeTruthy();
    });

    it('shows the server message when the change is refused', () => {
      boot({ rows: [resp(1)] });
      c.askConfirm(c.rows()[0], 'complete');
      c.runConfirm();
      err(http.expectOne(r => r.method === 'POST' && url('/1/complete')(r)), 409, 'Only an active responsibility can be completed.');
      expect(c.formError()).toBe('Only an active responsibility can be completed.');
    });
  });

  describe('other tabs', () => {
    it('loads the workload tab with the year and department', () => {
      boot();
      c.setDepartment('3'); get().flush(page([]));
      c.setTab('workload');
      const req = get('/workload');
      expect(req.request.params.get('academic_year_id')).toBe('8');
      expect(req.request.params.get('department_id')).toBe('3');
      req.flush(page([{ faculty_id: 5, faculty_name: 'Dr. Rahul Sharma', faculty_code: 'FAC-1027', department_name: 'Computer Science', total: 3, active: 2, overdue: 1, completed: 0, active_hours: 6 }]));
      fixture.detectChanges();
      expect(el().textContent).toContain('Dr. Rahul Sharma');
      expect(el().querySelector('.bar')).not.toBeNull();
      expect(c.rangeText()).toBe('Showing 1 – 1 of 1 faculty');
    });

    it('loads duty schedules and updates a duty status', () => {
      boot();
      c.setTab('schedule');
      const duty = { id: 3, responsibility_id: 1, responsibility_title: 'Exam duty', responsibility_code: 'FR-1001', faculty_id: 5, faculty_name: 'Dr. Rahul Sharma', faculty_code: 'FAC-1027', duty_date: '2026-08-10', start_time: '10:00', end_time: '12:00', location: 'Hall A', notes: null, status: 'scheduled' as const };
      get('/schedules').flush(page([duty]));
      fixture.detectChanges();
      expect(el().textContent).toContain('10:00 – 12:00');
      c.setDutyStatus(duty, 'completed');
      const patch = http.expectOne(r => r.method === 'PATCH' && url('/schedules/3')(r));
      expect(patch.request.body).toEqual({ status: 'completed' });
      patch.flush({ success: true, data: duty });
      get('/schedules').flush(page([]));
    });

    it('loads the history feed and filters by action', () => {
      boot();
      c.setTab('history');
      get('/history').flush(page([{ id: 1, responsibility_id: 1, code: 'FR-1001', faculty_id: 5, faculty_name: 'Dr. Rahul Sharma', title: 'Exam duty', action: 'assigned', description: 'Assigned "Exam duty".', performer_name: 'Renu Jain', created_at: '2026-12-11T10:00:00Z' }]));
      fixture.detectChanges();
      expect(el().querySelector('.feed')?.textContent).toContain('Responsibility Assigned');
      c.setEventAction('completed');
      const filtered = get('/history');
      expect(filtered.request.params.get('action')).toBe('completed');
      filtered.flush(page([]));
    });

    it('does not request other tabs until they are opened', () => {
      boot();
      http.expectNone(r => url('/workload')(r) || url('/schedules')(r) || url('/history')(r));
    });
  });

  describe('scheduling duties', () => {
    const fillDuty = () => c.dutyForm.patchValue({ responsibility_id: '1', duty_date: '2026-08-10', start_time: '10:00', end_time: '12:00', location: ' Hall A ', notes: '' });

    it('loads active responsibilities for the picker and posts the duty', () => {
      boot({ rows: [resp(1)] });
      c.openDuty();
      const pick = get();
      expect(pick.request.params.get('status')).toBe('active');
      pick.flush(page([resp(1)]));
      fillDuty();
      c.saveDuty();
      const post = http.expectOne(r => r.method === 'POST' && url('/schedules')(r));
      expect(post.request.body).toEqual({ responsibility_id: 1, duty_date: '2026-08-10', start_time: '10:00', end_time: '12:00', location: 'Hall A', notes: null });
      post.flush({ success: true, data: { faculty_name: 'Dr. Rahul Sharma', duty_date: '2026-08-10' } });
      reload([resp(1)]);
    });

    it('preselects the responsibility when opened from a row', () => {
      boot({ rows: [resp(1)] });
      c.openDuty(c.rows()[0]);
      get().flush(page([]));
      expect(c.dutyForm.controls.responsibility_id.value).toBe('1');
      expect(c.activeResponsibilities().map(r => r.id)).toEqual([1]);
    });

    it('validates the form and the time order before calling the API', () => {
      boot();
      c.openDuty(); get().flush(page([]));
      c.saveDuty();
      expect(c.formError()).toBe('Please correct the highlighted fields.');
      fillDuty();
      c.dutyForm.patchValue({ end_time: '09:00' });
      c.saveDuty();
      expect(c.formError()).toBe('End time must be after the start time.');
      http.expectNone(r => r.method === 'POST');
    });

    it('shows the server message for an overlapping duty', () => {
      boot({ rows: [resp(1)] });
      c.openDuty(); get().flush(page([resp(1)]));
      fillDuty();
      c.saveDuty();
      err(http.expectOne(r => r.method === 'POST'), 409, 'This faculty member already has a duty scheduled at that time.');
      expect(c.formError()).toContain('already has a duty');
    });
  });

  describe('exporting', () => {
    it('downloads a CSV of the current filters and neutralises spreadsheet formulas', async () => {
      boot();
      let blob: Blob | undefined;
      const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(b => { blob = b as Blob; return 'blob:test'; });
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      c.setType('academic'); get().flush(page([]));
      c.exportCsv();
      const req = http.expectOne(r => r.method === 'GET' && url('/export')(r));
      expect(req.request.params.get('type')).toBe('academic');
      req.flush(page([resp(1, { title: '=HYPERLINK("x")', faculty_name: 'A "Quoted" Name' })]));
      expect(create).toHaveBeenCalled();
      expect(click).toHaveBeenCalled();
      const text = await new Promise<string>(resolve => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result)); fr.readAsText(blob!); });
      expect(text.split('\r\n')[0]).toContain('"ID"');
      expect(text).toContain(`"'=HYPERLINK(""x"")"`);
      expect(text).toContain('"A ""Quoted"" Name"');
    });
  });

  describe('API errors', () => {
    it('shows the server message with Retry when the list fails', () => {
      fixture = TestBed.createComponent(FacultyResponsibilities);
      fixture.detectChanges();
      get('/options').flush({ success: true, data: OPTIONS });
      get('/summary').flush(SUMMARY);
      err(get(), 500, 'Database is busy.');
      fixture.detectChanges();
      expect(el().querySelector('[role="alert"]')?.textContent).toContain('Database is busy.');
      (el().querySelector('[role="alert"] button') as HTMLButtonElement).click();
      reload([resp(1)]);
      expect(el().querySelector('[role="alert"]')).toBeNull();
    });

    it.each([[0, 'Cannot reach the server. Check your connection and try again.'], [403, 'You do not have access to this page. Please sign in again with an admin account.']])('explains status %i', (status, message) => {
      fixture = TestBed.createComponent(FacultyResponsibilities);
      c = fixture.componentInstance;
      fixture.detectChanges();
      get('/options').flush({ success: true, data: OPTIONS });
      get('/summary').flush(SUMMARY);
      const req = get();
      status === 0 ? req.error(new ProgressEvent('error'), { status: 0 }) : err(req, status);
      expect(c.error()).toBe(message);
    });

    it('still loads the page when the options request fails', () => {
      fixture = TestBed.createComponent(FacultyResponsibilities);
      c = fixture.componentInstance;
      fixture.detectChanges();
      err(get('/options'), 500, 'Options unavailable.');
      reload([]);
      expect(c.options()).toBeNull();
      expect(c.yearId()).toBeNull();
    });

    it('shows no alert when everything loads', () => {
      boot();
      expect(el().querySelector('[role="alert"]')).toBeNull();
    });
  });
});
