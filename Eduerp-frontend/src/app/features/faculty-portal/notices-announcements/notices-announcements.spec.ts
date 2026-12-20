import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';
import { FacultyNoticesAnnouncements, addDays, csvCell, ymd } from './notices-announcements';

const TODAY = ymd(new Date());
const TOMORROW = addDays(TODAY, 1);

const OVERVIEW = { data: {
  faculty: { id: 7, name: 'Renuka Sharma', department_id: 2, department_name: 'Computer Science' },
  academic_years: [{ id: 8, name: '2026-2027', is_current: true }], academic_year_id: null,
  summary: { total: 6, active: 3, scheduled: 1, drafts: 1, archived: 1, expired: 0, published: 3, reach: 48, reads: 9 },
  courses: [{ id: 3, name: 'B.Tech (CSE)', students: 40 }, { id: 4, name: 'B.Sc (IT)', students: 25 }],
  audiences: ['students', 'faculty'], priorities: ['normal', 'important', 'urgent'], statuses: ['draft', 'scheduled', 'published', 'expired', 'archived'] } };

const NOTICE = { id: 41, title: 'Semester IV Exam Schedule Released', description: 'Examination timetable for Semester IV has been published.', audience: 'students',
  priority: 'urgent', publish_date: '2026-12-10', expires_at: null, status: 'published', effective_status: 'published', created_at: '2026-12-10 10:00:00', updated_at: '2026-12-10 10:00:00',
  reads: 30, last_read_at: '2026-12-11T09:30:00', intended: 40, read_percent: 75, target_names: 'B.Tech (CSE)', course_ids: [3], department_ids: [], targets: ['B.Tech (CSE)'] };
const DRAFT = { ...NOTICE, id: 42, title: 'Lab Maintenance', status: 'draft', effective_status: 'draft', reads: 0, read_percent: 0, priority: 'normal' };
const ARCHIVED = { ...NOTICE, id: 43, title: 'Old Notice', status: 'archived', effective_status: 'archived' };
const LIST = (rows: unknown[] = [NOTICE, DRAFT]) => ({ data: { data: rows, pagination: { page: 1, limit: 6, total: rows.length, totalPages: 1 } } });

describe('FacultyNoticesAnnouncements', () => {
  let fixture: ComponentFixture<FacultyNoticesAnnouncements>;
  let c: FacultyNoticesAnnouncements;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [FacultyNoticesAnnouncements], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    fixture = TestBed.createComponent(FacultyNoticesAnnouncements);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { http.verify(); });

  const get = (suffix: string, method = 'GET'): TestRequest => http.expectOne(r => r.url.endsWith(`/faculty-notices${suffix}`) && r.method === method);
  const boot = (rows: unknown[] = [NOTICE, DRAFT], detail: object = NOTICE) => {
    fixture.detectChanges();
    get('/overview').flush(OVERVIEW);
    get('/notices').flush(LIST(rows));
    if (rows.length) get(`/notices/${(rows[0] as { id: number }).id}`).flush({ data: detail });
    fixture.detectChanges();
  };
  /** The refresh that follows every write: cards, list and the open notice. */
  const refresh = (rows: unknown[], detailId: number, detail: object) => {
    get('/overview').flush(OVERVIEW); get('/notices').flush(LIST(rows)); get(`/notices/${detailId}`).flush({ data: detail });
  };
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

  it('shows the real counts, notices and the first notice with its reach', () => {
    boot();
    expect(c.state()).toBe('ready');
    expect(c.cards().reach).toBe(48);
    expect(text()).toContain('Total Notices');
    expect(text()).toContain('Semester IV Exam Schedule Released');
    expect(text()).toContain('Students (B.Tech (CSE))');
    expect(text()).toContain('30 of 40 intended students have opened this notice.');
    expect(text()).toContain('75%');
    expect(text()).toContain('Downloads and acknowledgements are not tracked.');
    expect(text()).not.toMatch(/coming soon/i);
    expect(c.selectedId()).toBe(41);
  });

  it('draws the workflow board from the counts and filters when a step is chosen', () => {
    boot();
    expect(c.board().map(b => [b.label, b.count])).toEqual([['Published', 3], ['Scheduled', 1], ['Drafts', 1], ['Archived', 1]]);
    c.fromBoard('scheduled');
    const r = get('/notices');
    expect(r.request.params.get('status')).toBe('scheduled');
    expect(r.request.params.get('limit')).toBe('6');
    r.flush(LIST([]));
    fixture.detectChanges();
    expect(c.detail()).toBeNull();
    expect(text()).toContain('No notices match these filters.');
  });

  it('sends the staged filters only when Apply Filters is used', () => {
    boot();
    c.fPriority = 'urgent'; c.fAudience = 'students'; c.fStatus = 'published';
    http.expectNone(r => r.url.endsWith('/faculty-notices/notices'));
    c.applyFilters();
    const r = get('/notices');
    expect(r.request.params.get('priority')).toBe('urgent');
    expect(r.request.params.get('audience')).toBe('students');
    expect(r.request.params.get('status')).toBe('published');
    expect(r.request.params.get('page')).toBe('1');
    r.flush(LIST([NOTICE]));
  });

  it('shows an empty state when no notice was created', () => {
    fixture.detectChanges();
    get('/overview').flush({ data: { ...OVERVIEW.data, summary: { ...OVERVIEW.data.summary, total: 0, active: 0, scheduled: 0, drafts: 0, archived: 0, published: 0, reach: 0 } } });
    get('/notices').flush(LIST([]));
    fixture.detectChanges();
    expect(text()).toContain('You have not created any notice yet.');
  });

  it('shows an error with Retry, and a forbidden state', () => {
    fixture.detectChanges();
    get('/overview').flush({ message: 'Database unavailable.' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(c.state()).toBe('error');
    expect(text()).toContain('Database unavailable.');
    c.retry();
    get('/overview').flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    expect(c.state()).toBe('forbidden');
  });

  it('lists received notices and marks one as read', () => {
    boot();
    c.setTab('received');
    get('/received').flush({ data: { data: [{ id: 90, title: 'Faculty Meeting', description: 'Curriculum review.', audience: 'faculty', priority: 'important', publish_date: '2026-12-12', read_at: null, creator_name: 'Admin' }],
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1 } } });
    fixture.detectChanges();
    expect(text()).toContain('Faculty Meeting');
    c.markRead(c.inbox()[0]);
    get('/received/90/read', 'POST').flush({ data: { id: 90 } });
    get('/received').flush({ data: { data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 1 } } });
  });

  it('shows recent activity from the audit log', () => {
    boot();
    c.setTab('activity');
    get('/activity').flush({ data: { data: [{ id: 1, action: 'created', entity_id: 41, entity_label: 'x', description: 'Notice "Semester IV" published.', created_at: '2026-12-10 10:00:00' }],
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1 } } });
    fixture.detectChanges();
    expect(text()).toContain('Notice "Semester IV" published.');
  });

  it('checks the form before sending, then publishes to the chosen courses', () => {
    boot();
    c.openForm('create');
    c.save('publish');
    expect(c.formError()).toBe('Title must be 3 to 255 characters.');
    c.form.title = 'Lab timing change';
    c.save('publish');
    expect(c.formError()).toBe('Enter the notice message.');
    c.form.description = 'Moved to 2 PM.';
    c.save('publish');
    expect(c.formError()).toBe('Select at least one course you teach.');
    c.toggleCourse(3, true);
    c.form.publish_date = addDays(TODAY, -1);
    c.save('publish');
    expect(c.formError()).toBe('The publish date cannot be in the past.');
    c.form.publish_date = TODAY;
    c.form.expires_on = TODAY;
    c.save('publish');
    expect(c.formError()).toBe('Expiry must be after the publish date.');
    c.form.expires_on = '';
    c.save('publish');
    const post = get('/notices', 'POST');
    expect(post.request.body).toMatchObject({ title: 'Lab timing change', audience: 'students', course_ids: [3], publish_date: TODAY, action: 'publish', expires_at: null });
    post.flush({ data: { ...NOTICE, id: 50 } });
    refresh([NOTICE, DRAFT], 50, { ...NOTICE, id: 50 });
    expect(c.dialog()).toBeNull();
    expect(c.notice()).toBe('Notice published.');
  });

  it('schedules only for a future date and notifies the department for the faculty audience', () => {
    boot();
    c.openForm('schedule');
    expect(c.form.publish_date).toBe(TOMORROW);
    c.form.title = 'Department meeting'; c.form.description = 'Friday 3 PM.';
    c.setAudience('faculty');
    c.form.publish_date = TODAY;
    c.save('publish');
    expect(c.formError()).toContain('Choose a future date');
    c.form.publish_date = TOMORROW;
    c.save('publish');
    const post = get('/notices', 'POST');
    expect(post.request.body).toMatchObject({ audience: 'faculty', course_ids: [], publish_date: TOMORROW, action: 'publish' });
    post.flush({ data: { ...NOTICE, id: 51 } });
    refresh([NOTICE], 51, { ...NOTICE, id: 51 });
    expect(c.notice()).toBe('Notice scheduled.');
  });

  it('edits a draft, publishes it, and archives and restores with a confirmation', () => {
    boot([DRAFT, NOTICE], DRAFT);
    expect(c.canEdit(DRAFT as never)).toBe(true);
    expect(c.canEdit(NOTICE as never)).toBe(false);
    c.openForm('edit', DRAFT as never);
    expect(c.form.title).toBe('Lab Maintenance');
    c.form.title = 'Lab Maintenance - Saturday';
    c.save();
    const patch = get('/notices/42', 'PATCH');
    expect(patch.request.body.title).toBe('Lab Maintenance - Saturday');
    expect('action' in patch.request.body).toBe(false);
    patch.flush({ data: DRAFT });
    refresh([DRAFT, NOTICE], 42, DRAFT);

    c.publish(DRAFT as never);
    get('/notices/42/publish', 'POST').flush({ data: NOTICE });
    refresh([DRAFT, NOTICE], 42, NOTICE);

    c.confirmArchive.set(true);
    c.archive(NOTICE as never);
    get('/notices/41/archive', 'POST').flush({ data: ARCHIVED });
    get('/overview').flush(OVERVIEW); get('/notices').flush(LIST([DRAFT, NOTICE])); get('/notices/42').flush({ data: NOTICE });
    expect(c.confirmArchive()).toBe(false);

    c.restore(ARCHIVED as never);
    get('/notices/43/restore', 'POST').flush({ data: DRAFT });
    get('/overview').flush(OVERVIEW); get('/notices').flush(LIST([DRAFT, NOTICE])); get('/notices/42').flush({ data: NOTICE });
    expect(c.notice()).toBe('Notice restored to draft.');
  });

  it('shows the server message when a write is refused', () => {
    boot();
    c.openForm('create');
    c.form.title = 'Lab timing change'; c.form.description = 'Moved.'; c.toggleCourse(3, true);
    c.save('draft');
    get('/notices', 'POST').flush({ message: 'You can send notices only to courses you teach.' }, { status: 403, statusText: 'Forbidden' });
    expect(c.formError()).toBe('You can send notices only to courses you teach.');
    expect(c.saving()).toBe(false);
    expect(c.dialog()).toBe('create');
  });

  it('exports every filtered notice as a safe CSV', () => {
    boot();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const create = vi.fn(() => 'blob:test');
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    c.exportCsv();
    const r = get('/notices');
    expect(r.request.params.get('limit')).toBe('1000');
    r.flush(LIST([{ ...NOTICE, title: '=HYPERLINK("x")' }]));
    expect(create).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(c.notice()).toBe('Exported 1 notice.');
    click.mockRestore();
  });

  it('neutralises spreadsheet formulas in CSV cells', () => {
    expect(csvCell('=SUM(A1)')).toBe(`"'=SUM(A1)"`);
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(null)).toBe('""');
  });
});
