import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { ExaminationReports } from './examination-reports';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { Charts, Overview, ReportOptions, SubjectRow } from '../../core/models/examination-reports.model';

/** Every request goes through HttpTestingController, so no test can reach a backend or a database. */
const OPTIONS: ReportOptions = {
  academic_years: [{ id: 9, name: '2025-2026', is_current: false }, { id: 8, name: '2026-2027', is_current: true }, { id: 36, name: 'DEMO-AY-2026-27', is_current: false }],
  departments: [{ id: 3, name: 'Computer Science' }, { id: 4, name: 'Business' }],
  programs: [{ id: 11, name: 'B.Tech (CSE)', department_id: 3 }, { id: 12, name: 'BBA', department_id: 4 }],
  semesters: [1, 2, 3],
  examinations: [
    { id: 1, title: 'End Semester (Odd)', code: 'E1', exam_type: 'end_semester', type_label: 'End Sem', academic_year_id: 8, course_id: 11, semester_id: 1, status: 'published' },
    { id: 2, title: 'Mid Semester', code: 'E2', exam_type: 'mid_semester', type_label: 'Mid Sem', academic_year_id: 9, course_id: 12, semester_id: 2, status: 'completed' },
  ],
  attention_below: 85,
};
const OVERVIEW: Overview = {
  cards: {
    total_exams: { value: 48, previous: 44, change: 9.1 }, reports_generated: { value: 126, previous: 109, change: 15.6 },
    attention: { value: 7, previous: 5, change: 40 }, pass_rate: { value: 92.4, previous: 90.6, change: 1.8 },
  },
  findings: { pass_rate: 92.4, pass_rate_previous: 90.6, best: { name: 'Data Structures', code: 'CS303', pass_rate: 94.6, avg_score: 78.6 }, attention_count: 7,
    attention_examples: [{ name: 'Thermodynamics', pass_rate: 90.2 }, { name: 'Mathematics', pass_rate: 80.1 }], toppers: 26, topper_threshold: 85, subjects_considered: 5 },
  attention_below: 85,
};
const CHARTS: Charts = {
  subjects: [{ name: 'Data Structures', code: 'CS303', pass_rate: 94.6, avg_score: 78.6, appeared: 485 }, { name: 'Mathematics', code: 'MA201', pass_rate: 91.8, avg_score: 72.4, appeared: 478 }],
  trend: [{ label: 'Mid Semester', pass_rate: 88, avg_score: 70, appeared: 400 }, { label: 'End Semester', pass_rate: 92, avg_score: 75, appeared: 420 }, { label: 'Practical', pass_rate: 95, avg_score: 80, appeared: 300 }],
};
const row = (id: number, patch: Partial<SubjectRow> = {}): SubjectRow => ({
  schedule_id: id, course_subject_id: id, code: `CS${300 + id}`, name: `Subject ${id}`, examination_id: 1, exam_title: 'End Semester (Odd)', exam_type: 'end_semester', exam_label: 'End Sem', exam_status: 'published',
  course_id: 11, course_name: 'B.Tech (CSE)', appeared: 485, passed: 459, failed: 26, absent: 3, supplementary: 10, avg_score: 78.6, highest: 99, lowest: 48, pass_rate: 94.6, trend: [90, 92, 94.6], ...patch,
});
const page = <T>(data: T[], total = data.length, p = 1) => ({ success: true, data, pagination: { page: p, limit: 10, total, totalPages: Math.max(1, Math.ceil(total / 10)) } });

describe('ExaminationReports (API driven)', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<ExaminationReports>;
  let c: ExaminationReports;
  const el = () => fixture.nativeElement as HTMLElement;
  const url = (suffix: string) => (r: { url: string }) => r.url.endsWith(`/examination-reports${suffix}`);
  const get = (suffix: string) => http.expectOne(r => r.method === 'GET' && url(suffix)(r));
  const reload = (rows: SubjectRow[] = [], total = rows.length) => { get('/overview').flush({ success: true, data: OVERVIEW }); get('/charts').flush({ success: true, data: CHARTS }); get('/subjects').flush(page(rows, total)); fixture.detectChanges(); };
  const err = (req: TestRequest, status: number, message?: string) => req.flush(message ? { success: false, message } : {}, { status, statusText: 'err' });

  function boot(opts: { rows?: SubjectRow[]; total?: number; global?: number | null } = {}) {
    if (opts.global !== undefined) TestBed.inject(AcademicYearService).viewingYearId.set(opts.global);
    fixture = TestBed.createComponent(ExaminationReports);
    c = fixture.componentInstance;
    fixture.detectChanges();
    get('/options').flush({ success: true, data: OPTIONS });
    reload(opts.rows ?? [], opts.total);
  }

  beforeEach(async () => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    await TestBed.configureTestingModule({ imports: [ExaminationReports], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { vi.restoreAllMocks(); http.verify(); });

  describe('cards, chart and findings', () => {
    it('shows the API figures with the change since the previous year', () => {
      boot({ rows: [row(1)] });
      const text = el().querySelector('.stats')!.textContent!;
      expect(text).toContain('48');
      expect(text).toContain('126');
      expect(text).toContain('92.4%');
      expect(text).toContain('+9.1%');
      expect(text).toContain('+1.8 pts');
      expect(text).toContain('+40.0%');
      expect(text).toContain('vs. previous year');
    });

    it('colours more subjects needing attention as bad, and a higher pass rate as good', () => {
      boot();
      const pills = el().querySelectorAll('.stats .pill');
      expect(pills[2].classList.contains('down')).toBe(true);
      expect(pills[3].classList.contains('up')).toBe(true);
      expect(c.deltaClass(1, true)).toBe('down');
      expect(c.deltaClass(-1, true)).toBe('up');
      expect(c.deltaClass(0)).toBe('flat');
    });

    it('hides the comparison when there is no previous year', () => {
      boot();
      expect(c.delta({ value: 5, previous: null, change: null }, 'percent')).toBeNull();
      expect(c.delta(undefined, 'percent')).toBeNull();
    });

    it('requests everything for the default academic year with credentials', () => {
      fixture = TestBed.createComponent(ExaminationReports);
      fixture.detectChanges();
      get('/options').flush({ success: true, data: OPTIONS });
      const o = get('/overview'), ch = get('/charts'), s = get('/subjects');
      expect(o.request.params.get('academic_year_id')).toBe('8');
      expect(o.request.withCredentials).toBe(true);
      expect(s.request.params.get('page')).toBe('1');
      expect(s.request.params.get('limit')).toBe('10');
      o.flush({ success: true, data: OVERVIEW }); ch.flush({ success: true, data: CHARTS }); s.flush(page([]));
    });

    it('prefers the header academic year', () => {
      boot({ global: 36 });
      expect(c.applied().year).toBe('36');
    });

    it('draws one bar and one line point per subject, and switches to the exam trend', () => {
      boot();
      const g = c.chart();
      expect(g.empty).toBe(false);
      expect(g.bars.length).toBe(2);
      expect(g.points.length).toBe(2);
      expect(g.path.startsWith('M')).toBe(true);
      expect(el().querySelectorAll('svg.chart rect.bar').length).toBe(2);
      c.setChartMode('trend');
      fixture.detectChanges();
      expect(c.chart().bars.length).toBe(3);
      expect(c.chart().bars[0].label).toBe('Mid Semester');
    });

    it('keeps bars inside the plot and ticks inside 0 to 100', () => {
      boot();
      const g = c.chart();
      for (const b of g.bars) { expect(b.y).toBeGreaterThanOrEqual(g.T); expect(b.y + b.h).toBeCloseTo(g.base, 5); }
      expect(g.left[0].text.endsWith('%')).toBe(true);
      expect(g.left[0].text).toBe('0%');
      expect(g.right[0].text).toBe('0');
      expect(g.left[g.left.length - 1].text).toBe('100%');
    });

    it('shows an empty state when there are no marks to chart', () => {
      fixture = TestBed.createComponent(ExaminationReports);
      c = fixture.componentInstance;
      fixture.detectChanges();
      get('/options').flush({ success: true, data: OPTIONS });
      get('/overview').flush({ success: true, data: OVERVIEW });
      get('/charts').flush({ success: true, data: { subjects: [], trend: [] } });
      get('/subjects').flush(page([]));
      fixture.detectChanges();
      expect(c.chart().empty).toBe(true);
      expect(el().textContent).toContain('No approved marks to chart for these filters.');
    });

    it('writes the key findings from the figures', () => {
      boot();
      expect(c.passText()).toBe('Up by 1.8 percentage points from 90.6% (previous year).');
      expect(c.bestText()).toBe('Highest pass rate (94.6%) and average score (78.6%).');
      expect(c.attentionText()).toBe('Pass rate below 85%, including Thermodynamics (90.2%) and Mathematics (80.1%).');
      expect(el().querySelector('.findings')?.textContent).toContain('Provisional top performers: 26');
    });
  });

  it('clears an examination when its program does not belong to the selected department', () => {
    boot();
    c.setField('exam', '1');
    c.setField('dept', '4');
    expect(c.draft().exam).toBe('');
    expect(c.examChoices().some(e => e.id === 1)).toBe(false);
  });

  describe('subject table', () => {
    it('renders a row with code, exam, counts, score colour and a trend line', () => {
      boot({ rows: [row(1)] });
      const tr = el().querySelector('tbody tr')!;
      expect(tr.querySelector('.code-chip')?.textContent?.trim()).toBe('CS301');
      expect(tr.textContent).toContain('Subject 1');
      expect(tr.textContent).toContain('End Sem');
      expect(tr.textContent).toContain('485');
      expect(tr.querySelector('.score.good')?.textContent?.trim()).toBe('78.6');
      expect(tr.querySelector('svg.spark path')).not.toBeNull();
    });

    it('colours scores by band', () => {
      boot();
      expect([c.scoreClass(78.6), c.scoreClass(72), c.scoreClass(69.5), c.scoreClass(null)]).toEqual(['good', 'mid', 'bad', '']);
    });

    it('draws a green trend when the pass rate rose and a violet one when it fell', () => {
      boot();
      expect(c.spark([80, 90]).color).toBe('#16a34a');
      expect(c.spark([90, 80]).color).toBe('#7c3aed');
      expect(c.spark([]).path).toBe('');
      expect(c.spark([88]).path).toContain('L');
    });

    it('sorts by a column and changes the page size', () => {
      boot({ rows: [row(1)], total: 25 });
      c.toggleSort('avg');
      let req = get('/subjects');
      expect([req.request.params.get('sortBy'), req.request.params.get('sortOrder')]).toEqual(['avg', 'asc']);
      req.flush(page([row(1)], 25));
      c.toggleSort('avg');
      req = get('/subjects');
      expect(req.request.params.get('sortOrder')).toBe('desc');
      req.flush(page([row(1)], 25));
      c.setPerPage('25');
      req = get('/subjects');
      expect(req.request.params.get('limit')).toBe('25');
      req.flush(page([row(1)], 25));
    });

    it('moves between pages and returns to the last valid page when a page becomes empty', () => {
      boot({ rows: [row(1)], total: 25 });
      c.go(3); get('/subjects').flush(page([row(1)], 25, 3));
      c.go(3);
      get('/subjects').flush(page([], 12, 3));
      const retry = get('/subjects');
      expect(retry.request.params.get('page')).toBe('2');
      retry.flush(page([row(2)], 12, 2));
      expect(c.rangeText()).toContain('of 12 subjects');
    });

    it('shows "(filtered results)" only when a filter is applied', () => {
      boot({ rows: [row(1)], total: 1 });
      expect(c.rangeText()).toBe('Showing 1–1 of 1 subjects');
      c.setField('dept', '3'); c.apply(); reload([row(1)]);
      expect(c.rangeText()).toBe('Showing 1–1 of 1 subjects (filtered results)');
    });

    it('opens the details dialog and loads the score distribution', () => {
      boot({ rows: [row(1)] });
      c.openDetail(c.subjects()[0]);
      const req = get('/distribution');
      expect(req.request.params.get('examination_id')).toBe('1');
      expect(req.request.params.get('search')).toBe('CS301');
      req.flush({ ...page([row(1, { bands: [1, 2, 3, 4, 5] })]), band_labels: [] });
      fixture.detectChanges();
      expect(c.detailBands()).toEqual([1, 2, 3, 4, 5]);
      expect(el().querySelector('#er-detail-title')?.textContent).toContain('Subject 1');
    });

    it('"analyse" jumps to Subject Analysis filtered by the subject code', () => {
      boot({ rows: [row(1)] });
      c.analyse(c.subjects()[0]);
      const req = get('/distribution');
      expect(req.request.params.get('search')).toBe('CS301');
      expect(req.request.params.get('limit')).toBe('9');
      req.flush({ ...page([]), band_labels: [] });
      expect(c.tab()).toBe('subjects');
    });
  });

  describe('filters', () => {
    it('applies the filters only when Search is pressed', () => {
      boot();
      c.setField('dept', '3'); c.setField('course', '11'); c.setField('sem', '2'); c.setField('pub', 'published');
      http.expectNone(r => r.method === 'GET' && url('/subjects')(r));
      c.apply();
      const o = get('/overview'), s = get('/subjects');
      expect(o.request.params.get('department_id')).toBe('3');
      expect(o.request.params.get('course_id')).toBe('11');
      expect(o.request.params.get('semester_number')).toBe('2');
      expect(s.request.params.get('publication')).toBe('published');
      o.flush({ success: true, data: OVERVIEW }); get('/charts').flush({ success: true, data: CHARTS }); s.flush(page([]));
    });

    it('only offers examinations of the chosen year and program, and drops a stale choice', () => {
      boot();
      expect(c.examChoices().map(e => e.id)).toEqual([1]);
      c.setField('exam', '1');
      c.setField('year', '9');
      expect(c.draft().exam).toBe('');
      expect(c.examChoices().map(e => e.id)).toEqual([2]);
      c.setField('course', '11');
      expect(c.examChoices()).toEqual([]);
    });

    it('lists programs of the chosen department and drops a program that no longer fits', () => {
      boot();
      c.setField('course', '11');
      c.setField('dept', '4');
      expect(c.draft().course).toBe('');
      expect(c.programsForDept().map(p => p.id)).toEqual([12]);
    });

    it('Clear Filters returns to the default year with nothing else set', () => {
      boot();
      c.setField('exam', '1'); c.setField('dept', '3'); c.apply(); reload();
      c.clear();
      expect(c.applied()).toEqual({ year: '8', exam: '', dept: '', course: '', sem: '', pub: '' });
      reload();
    });

    it('the header year follows straight away', () => {
      boot();
      c.setYearNow('36');
      const o = get('/overview');
      expect(o.request.params.get('academic_year_id')).toBe('36');
      o.flush({ success: true, data: OVERVIEW }); get('/charts').flush({ success: true, data: CHARTS }); get('/subjects').flush(page([]));
    });
  });

  describe('other tabs', () => {
    it('Subject Analysis loads cards of 9 with their score bands', () => {
      boot();
      c.setTab('subjects');
      get('/distribution').flush({ ...page([row(1, { bands: [1, 2, 3, 4, 5] })]), band_labels: ['Below 40', '40–59', '60–74', '75–89', '90+'] });
      fixture.detectChanges();
      expect(el().querySelectorAll('.scard').length).toBe(1);
      expect(el().querySelectorAll('.scard .hist .col').length).toBe(5);
      c.setSort('pass_rate');
      const req = get('/distribution');
      expect([req.request.params.get('sortBy'), req.request.params.get('sortOrder')]).toEqual(['pass_rate', 'desc']);
      req.flush({ ...page([]), band_labels: [] });
    });

    it('Program Reports lists programs with a pass-rate badge', () => {
      boot();
      c.setTab('programs');
      get('/programs').flush(page([{ course_id: 11, name: 'B.Tech (CSE)', department_name: 'CS', exams: 4, subjects: 12, students: 60, appeared: 300, passed: 270, failed: 30, avg_score: 71.5, pass_rate: 90 }]));
      fixture.detectChanges();
      expect(el().querySelector('tbody tr')?.textContent).toContain('B.Tech (CSE)');
      expect(el().querySelector('.score.good')?.textContent).toContain('90.0%');
    });

    it('Top & Low Performers switches between best and weakest', () => {
      boot();
      c.setTab('performers');
      expect(get('/performers').request.params.get('kind')).toBe('top');
      http.match(r => url('/performers')(r));
      c.setKind('low');
      const req = get('/performers');
      expect(req.request.params.get('kind')).toBe('low');
      req.flush(page([{ rank: 1, student_id: 1, student_name: 'Arjun Verma', enrollment_id: 'ENR1', course_name: 'BBA', subjects: 5, avg_score: 41.2, lowest: 30, highest: 52, failed: 3 }]));
      fixture.detectChanges();
      expect(el().querySelector('tbody tr')?.textContent).toContain('Arjun Verma');
      expect(el().querySelector('.late')?.textContent).toContain('3');
    });

    it('Export loads the report history', () => {
      boot();
      c.setTab('export');
      const req = get('/runs');
      expect(req.request.params.get('academic_year_id')).toBe('8');
      req.flush(page([{ id: 1, report_type: 'subject', format: 'csv', label: 'Subject-wise report · AY 2026-2027 (CSV)', row_count: 5, generated_by_name: 'Renu Jain', created_at: '2026-12-12T10:00:00Z' }]));
      fixture.detectChanges();
      expect(el().textContent).toContain('Subject-wise report');
      expect(el().textContent).toContain('Renu Jain');
    });
  });

  describe('generating reports', () => {
    const generated = (rows: Record<string, unknown>[]) => ({ success: true, data: { run: { id: 3, report_type: 'subject', format: 'csv', label: 'Subject-wise report (CSV)', row_count: rows.length }, rows } });

    it('posts the filters, downloads a CSV with safe cells, and refreshes the report count', async () => {
      boot();
      let blob: Blob | undefined;
      vi.spyOn(URL, 'createObjectURL').mockImplementation(b => { blob = b as Blob; return 'blob:test'; });
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      c.setField('dept', '3'); c.apply(); reload();
      c.generate('subject', 'csv');
      const post = http.expectOne(r => r.method === 'POST' && url('/generate')(r));
      expect(post.request.body).toMatchObject({ report_type: 'subject', format: 'csv', academic_year_id: 8, department_id: 3, examination_id: null });
      post.flush(generated([{ code: 'CS301', name: '=HYPERLINK("x")', exam_title: 'End', course_name: 'A "Q" B', appeared: 5, passed: 4, failed: 1, absent: 0, supplementary: 0, pass_rate: 80, avg_score: 70, highest: 90, lowest: 40 }]));
      get('/overview').flush({ success: true, data: OVERVIEW });
      expect(click).toHaveBeenCalled();
      const text = await new Promise<string>(resolve => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result)); fr.readAsText(blob!); });
      expect(text).toContain('"Pass Rate (%)"');
      expect(text).toContain('"Academic year ID","8"');
      expect(text).toContain('"Department ID","3"');
      expect(text).toContain('"Definition"');
      expect(text).toContain(`"'=HYPERLINK(""x"")"`);
      expect(text).toContain('"A ""Q"" B"');
      expect(c.working()).toBe('');
    });

    it('opens a print view for PDF and writes the escaped rows into it', () => {
      boot();
      const doc = { open: vi.fn(), write: vi.fn(), close: vi.fn() };
      const win = { document: doc, focus: vi.fn(), print: vi.fn(), close: vi.fn() } as unknown as Window;
      vi.spyOn(window, 'open').mockReturnValue(win);
      vi.useFakeTimers();
      c.generate('subject', 'pdf');
      http.expectOne(r => r.method === 'POST').flush({ success: true, data: { run: { id: 4, report_type: 'subject', format: 'pdf', label: 'Subject-wise report (PDF)', row_count: 1 }, rows: [{ code: '<b>x</b>', name: 'Maths' }] } });
      get('/overview').flush({ success: true, data: OVERVIEW });
      const html = doc.write.mock.calls.map(x => x[0]).join('');
      expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
      expect(html).not.toContain('<b>x</b>');
      vi.advanceTimersByTime(300);
      expect((win as unknown as { print: ReturnType<typeof vi.fn> }).print).toHaveBeenCalled();
      vi.useRealTimers();
    });

    it('says so when the pop-up is blocked and sends no request', () => {
      boot();
      vi.spyOn(window, 'open').mockReturnValue(null);
      c.generate('program', 'pdf');
      expect(c.error()).toContain('Allow pop-ups');
      http.expectNone(r => r.method === 'POST');
    });

    it('shows the server message when generating fails, and closes the print window', () => {
      boot();
      const win = { document: { write: vi.fn() }, close: vi.fn() } as unknown as Window;
      vi.spyOn(window, 'open').mockReturnValue(win);
      c.generate('overview', 'pdf');
      err(http.expectOne(r => r.method === 'POST'), 503, 'Examination reports setup is pending. Run the 129_examination_report_runs migration.');
      expect(c.error()).toContain('129_examination_report_runs');
      expect((win as unknown as { close: ReturnType<typeof vi.fn> }).close).toHaveBeenCalled();
      expect(c.working()).toBe('');
    });

    it('exports one row as CSV without calling the server', () => {
      boot({ rows: [row(1)] });
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      c.exportRow(c.subjects()[0]);
      expect(click).toHaveBeenCalled();
      http.expectNone(r => r.method === 'POST');
    });
  });

  describe('API errors', () => {
    const start = () => { fixture = TestBed.createComponent(ExaminationReports); c = fixture.componentInstance; fixture.detectChanges(); get('/options').flush({ success: true, data: OPTIONS }); };

    it('shows the server message with Retry when the table fails', () => {
      start();
      get('/overview').flush({ success: true, data: OVERVIEW }); get('/charts').flush({ success: true, data: CHARTS });
      err(get('/subjects'), 500, 'Database is busy.');
      fixture.detectChanges();
      expect(el().querySelector('[role="alert"]')?.textContent).toContain('Database is busy.');
      (el().querySelector('[role="alert"] button') as HTMLButtonElement).click();
      reload([row(1)]);
      expect(el().querySelector('[role="alert"]')).toBeNull();
    });

    it.each([[0, 'Cannot reach the server. Check your connection and try again.'], [403, 'You do not have access to this page. Please sign in again with an admin account.']])('explains status %i', (status, message) => {
      start();
      get('/overview').flush({ success: true, data: OVERVIEW }); get('/charts').flush({ success: true, data: CHARTS });
      const req = get('/subjects');
      status === 0 ? req.error(new ProgressEvent('error'), { status: 0 }) : err(req, status);
      expect(c.error()).toBe(message);
    });

    it('still loads the page when the filter options fail', () => {
      fixture = TestBed.createComponent(ExaminationReports);
      c = fixture.componentInstance;
      fixture.detectChanges();
      err(get('/options'), 500, 'Options unavailable.');
      reload([]);
      expect(c.options()).toBeNull();
    });

    it('shows no alert when everything loads', () => {
      boot();
      expect(el().querySelector('[role="alert"]')).toBeNull();
    });
  });
});
