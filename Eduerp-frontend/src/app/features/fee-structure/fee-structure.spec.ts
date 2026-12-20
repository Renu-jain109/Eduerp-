import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { FeeStructure } from './fee-structure';
import { FeeStructureRow } from '../../core/models/fee-structure.model';

const row = (overrides: Partial<FeeStructureRow> = {}): FeeStructureRow => ({
  id: 7, name: 'B.Tech Sem 1 Tuition', description: null, status: 'active', category_id: 1, category_name: 'Tuition', category_icon: 'school',
  requires_program: true, allow_multiple_active: false, course_id: 3, course_name: 'B.Tech', academic_year_id: 2, academic_year_name: '2026-2027',
  amount: 125000, base_amount: 125000, effective_from: '2026-07-01', not_started: false, next_revision_on: null, next_revision_amount: null,
  created_at: '2026-05-01T00:00:00Z', updated_at: '2026-05-01T00:00:00Z',
  ...overrides,
});
const page = (rows: unknown[], total = rows.length) => ({ success: true, data: rows, pagination: { page: 1, limit: 10, total, totalPages: Math.max(1, Math.ceil(total / 10)) } });
const categories = [
  { id: 1, name: 'Tuition', description: null, icon: 'school', requires_program: true, allow_multiple_active: false, status: 'active', structure_count: 2, active_count: 1 },
  { id: 3, name: 'Hostel', description: null, icon: 'bed', requires_program: false, allow_multiple_active: true, status: 'active', structure_count: 1, active_count: 1 },
  { id: 5, name: 'Old', description: null, icon: 'category', requires_program: false, allow_multiple_active: true, status: 'inactive', structure_count: 0, active_count: 0 },
];
const options = { categories, courses: [{ id: 3, name: 'B.Tech' }], academic_years: [{ id: 2, name: '2026-2027', is_current: true }], icons: ['payments', 'school'] };
const summary = { total: 18, active: 14, draft: 2, archived: 1, upcoming_revisions: 3 };

function setup() {
  TestBed.configureTestingModule({ imports: [FeeStructure], providers: [provideHttpClient(), provideHttpClientTesting()] });
  const http = TestBed.inject(HttpTestingController);
  const component = TestBed.createComponent(FeeStructure).componentInstance;
  const take = (suffix: string, params?: Record<string, string>): TestRequest => http.expectOne(req => req.url.endsWith(suffix)
    && Object.entries(params ?? {}).every(([key, value]) => req.params.get(key) === value));
  return { http, component, take };
}

function ready(rows: FeeStructureRow[] = [row()], total = rows.length) {
  const ctx = setup();
  ctx.take('/fee-structures/options').flush({ success: true, data: options });
  ctx.take('/fee-structures/summary').flush({ success: true, data: summary });
  ctx.take('/fee-structures', { page: '1', limit: '10' }).flush(page(rows, total));
  return ctx;
}

// After any change the page refreshes the summary, the options and the directory.
const flushRefresh = (http: HttpTestingController) => {
  http.match(req => req.method === 'GET').forEach(req => {
    const url = req.request.url;
    if (url.endsWith('/summary')) req.flush({ success: true, data: summary });
    else if (url.endsWith('/options')) req.flush({ success: true, data: options });
    else req.flush(page([]));
  });
};

const detail = (overrides: Partial<FeeStructureRow> = {}) => ({ ...row(overrides), revisions: [], events: [] });

describe('FeeStructure', () => {
  it('loads structures, the summary and the filter options from the API', () => {
    const { http, component } = ready([row()], 18);
    expect(component.directory.rows().length).toBe(1);
    expect(component.directory.total()).toBe(18);
    expect(component.directory.pages()).toBe(2);
    expect(component.summary()?.upcoming_revisions).toBe(3);
    expect(component.activeCategories().map(item => item.id)).toEqual([1, 3]);
    http.verify();
  });

  it('formats rupees the Indian way and builds the two-letter badge', () => {
    const { component } = ready();
    expect(component.rupees(125000)).toBe('₹1,25,000');
    expect(component.rupees(250000.5)).toBe('₹2,50,000.5');
    expect(component.rupees(null)).toBe('—');
    expect(component.badge('B.Tech Sem 1 Tuition')).toBe('BT');
    expect(component.badge('MBA Semester Fee')).toBe('MB');
    expect(component.badge('Hostel Fee Plan A')).toBe('HO');
    expect(component.badge('A Plan')).toBe('AP');
    expect(component.change(100000, 108000)).toBe('+8.0%');
    expect(component.change(100000, 97000)).toBe('-3.0%');
    expect(component.formatDate('2026-07-01')).toContain('Jul 2026');
  });

  it('sends the chosen filters to the server and resets to page one', () => {
    const { http, component, take } = ready();
    component.search = 'tuition';
    component.yearId = '2';
    component.courseId = 'all';
    component.categoryId = '1';
    component.status = 'active';
    component.applyDirectory();
    take('/fee-structures', { search: 'tuition', academic_year_id: '2', course_id: 'all', category_id: '1', status: 'active', page: '1' }).flush(page([]));

    component.resetDirectory();
    const cleared = take('/fee-structures', { page: '1' });
    expect(cleared.request.params.has('search')).toBe(false);
    expect(cleared.request.params.has('status')).toBe(false);
    cleared.flush(page([]));
    http.verify();
  });

  it('checks a new structure before sending it, then sends the amount as text and the chosen status', () => {
    const { http, component } = ready();
    component.openStructure();
    expect(component.fYear).toBe(2);
    component.submitStructure(false);
    expect(component.formError()).toBe('Enter a name of at least 2 characters.');
    component.fName = 'B.Tech Sem 1 Tuition';
    component.submitStructure(false);
    expect(component.formError()).toBe('Choose a fee category.');

    component.fCategory = 1;
    component.submitStructure(false);
    expect(component.formError()).toBe('Tuition fees need a specific program.');
    component.fCourse = 3;
    component.fAmount = 0;
    component.submitStructure(false);
    expect(component.formError()).toBe('Enter an amount above zero with at most 2 decimals.');
    component.fAmount = 12.345;
    component.submitStructure(false);
    expect(component.formError()).toBe('Enter an amount above zero with at most 2 decimals.');
    component.fAmount = 125000;
    component.fStart = '';
    component.submitStructure(false);
    expect(component.formError()).toBe('Choose the date the structure starts.');
    http.expectNone(req => req.method === 'POST');

    component.fStart = '2026-07-01';
    component.submitStructure(true);
    const create = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/fee-structures'));
    expect(create.request.body).toEqual({ name: 'B.Tech Sem 1 Tuition', category_id: 1, course_id: 3, academic_year_id: 2, amount: '125000', effective_from: '2026-07-01', description: null, status: 'active' });
    create.flush({ success: false, message: '"Old" is already the active Tuition structure for this program and academic year.' }, { status: 409, statusText: 'Conflict' });
    expect(component.formError()).toContain('already the active Tuition structure');
    expect(component.saving()).toBe(false);
  });

  it('lets a category that does not need a program save with "All Programs"', () => {
    const { http, component } = ready();
    component.openStructure();
    component.fName = 'Hostel Fee Plan A';
    component.fCategory = 3;
    component.fAmount = 80000;
    component.fStart = '2026-07-01';
    expect(component.selectedCategory()?.requires_program).toBe(false);
    component.submitStructure(false);
    const create = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/fee-structures'));
    expect(create.request.body.course_id).toBeNull();
    expect(create.request.body.status).toBe('draft');
    create.flush({ success: true, message: 'Fee structure saved as draft.', data: detail() });
    flushRefresh(http);
  });

  it('on an active structure only the name and description are sent', () => {
    const { http, component } = ready();
    const active = row({ status: 'active', description: 'old' });
    component.openStructure(active);
    expect(component.identityLocked()).toBe(true);
    component.fName = 'Tuition 2026';
    component.fDescription = ' new text ';
    component.submitStructure(false);
    const patch = http.expectOne(req => req.method === 'PATCH' && req.url.endsWith('/fee-structures/7'));
    expect(patch.request.body).toEqual({ name: 'Tuition 2026', description: 'new text' });
    patch.flush({ success: true, message: 'Fee structure updated.', data: detail() });
    flushRefresh(http);
  });

  it('does not open an archived structure for editing', () => {
    const { component } = ready();
    component.openStructure(row({ status: 'archived' }));
    expect(component.editing()).toBeNull();
    expect(component.canEdit(row({ status: 'archived' }))).toBe(false);
  });

  it('only offers a revision for an active structure and checks the date, amount and reason', () => {
    const { http, component } = ready();
    component.openRevision(row({ status: 'draft' }));
    expect(component.revisionTarget()).toBeNull();

    component.openRevision(row({ status: 'active', effective_from: '2026-07-01' }));
    expect(component.revisionTarget()?.id).toBe(7);
    expect(component.revisionMinDate() >= component.today()).toBe(true);
    component.submitRevision();
    expect(component.formError()).toBe('Enter an amount above zero with at most 2 decimals.');
    component.rAmount = 135000;
    component.submitRevision();
    expect(component.formError()).toBe('Choose the date the new amount starts.');
    component.rDate = '2000-01-01';
    component.submitRevision();
    expect(component.formError()).toBe('The revision date cannot be before today or before the structure starts.');
    component.rDate = component.revisionMinDate();
    component.rReason = 'ab';
    component.submitRevision();
    expect(component.formError()).toBe('Give a reason of at least 3 characters.');
    http.expectNone(req => req.method === 'POST');

    component.rReason = ' Annual increase ';
    component.submitRevision();
    const post = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/fee-structures/7/revisions'));
    expect(post.request.body).toEqual({ new_amount: '135000', effective_from: component.revisionMinDate(), reason: 'Annual increase' });
    post.flush({ success: true, message: 'Revision scheduled.', data: detail() });
    flushRefresh(http);
  });

  it('runs lifecycle actions only on the right statuses', () => {
    const { http, component } = ready();
    component.askActivate(row({ status: 'active' }));
    component.askActivate(row({ status: 'archived' }));
    component.askArchive(row({ status: 'archived' }));
    component.askRestore(row({ status: 'draft' }));
    expect(component.confirmState()).toBeNull();

    component.askActivate(row({ status: 'draft' }));
    expect(component.confirmState()?.title).toBe('Activate this fee structure?');
    component.confirmRun();
    const activate = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/fee-structures/7/activate'));
    activate.flush({ success: true, message: 'Fee structure activated.', data: detail() });
    flushRefresh(http);

    component.askArchive(row({ status: 'active' }));
    expect(component.confirmState()?.askNote).toBe(true);
    component.confirmNote = 'Replaced';
    component.confirmRun();
    const archive = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/fee-structures/7/archive'));
    expect(archive.request.body).toEqual({ note: 'Replaced' });
    archive.flush({ success: false, message: 'This structure is already archived.' }, { status: 409, statusText: 'Conflict' });
    expect(component.formError()).toBe('This structure is already archived.');
    flushRefresh(http);

    component.askRestore(row({ status: 'archived' }));
    component.confirmRun();
    http.expectOne(req => req.method === 'POST' && req.url.endsWith('/fee-structures/7/restore')).flush({ success: true, message: 'Fee structure restored to draft.', data: detail() });
    flushRefresh(http);
  });

  it('cancels a revision through the confirm step', () => {
    const { http, component } = ready();
    component.askCancelRevision({ id: 11, effective_from: '2027-07-01', new_amount: 135000 });
    expect(component.confirmState()?.message).toContain('₹1,35,000');
    http.expectNone(req => req.method === 'POST');
    component.confirmRun();
    http.expectOne(req => req.method === 'POST' && req.url.endsWith('/fee-structures/revisions/11/cancel')).flush({ success: true, message: 'Revision cancelled.', data: detail() });
    flushRefresh(http);
  });

  it('loads revisions with the chosen state, categories on demand, and reports for a year', () => {
    const { http, component, take } = ready();
    component.revisionState = 'upcoming';
    component.setTab('revisions');
    take('/fee-structures/revisions', { state: 'upcoming', page: '1' }).flush(page([]));
    http.match(req => req.url.endsWith('/summary')).forEach(req => req.flush({ success: true, data: summary }));

    component.setTab('categories');
    take('/fee-structures/categories').flush({ success: true, data: categories });
    http.match(req => req.url.endsWith('/summary')).forEach(req => req.flush({ success: true, data: summary }));
    expect(component.categoryList().length).toBe(3);

    component.reportYear = '2';
    component.setTab('reports');
    take('/fee-structures/reports', { academic_year_id: '2' }).flush({ success: true, data: {
      academic_year_id: 2, totals: { total: 4, active: 3, draft: 1, archived: 0, average_active: 88500.46 }, by_category: [], by_program: [], by_year: [], upcoming: [] } });
    http.match(req => req.url.endsWith('/summary')).forEach(req => req.flush({ success: true, data: summary }));
    expect(component.report()?.totals.average_active).toBe(88500.46);
  });

  it('validates a category and only enables Save when a rule changed', () => {
    const { http, component } = ready();
    component.openCategory();
    component.categoryDraft.name = 'x';
    component.submitCategory();
    expect(component.formError()).toBe('Enter a name of at least 2 characters.');
    component.categoryDraft.name = 'Library';
    component.submitCategory();
    const post = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/fee-structures/categories'));
    expect(post.request.body).toMatchObject({ name: 'Library', requires_program: true, allow_multiple_active: false, status: 'active' });
    post.flush({ success: false, message: 'A fee category with this name already exists.' }, { status: 409, statusText: 'Conflict' });
    expect(component.formError()).toBe('A fee category with this name already exists.');

    component.openCategory(categories[0] as never);
    expect(component.categoryChanged()).toBe(false);
    component.categoryDraft.allow_multiple_active = true;
    expect(component.categoryChanged()).toBe(true);
  });

  it('shows a clear error when the fee tables are missing', () => {
    const { component, take } = setup();
    take('/fee-structures/options').flush({ success: false, message: 'Fee structure setup is pending. Run the 132_fee_structures migration.' }, { status: 503, statusText: 'Unavailable' });
    take('/fee-structures/summary').flush({ success: false }, { status: 503, statusText: 'Unavailable' });
    take('/fee-structures', { page: '1' }).flush({ success: false, message: 'Fee structure setup is pending. Run the 132_fee_structures migration.' }, { status: 503, statusText: 'Unavailable' });
    expect(component.directory.error()).toContain('132_fee_structures');
    expect(component.optionsError()).toContain('132_fee_structures');
  });
});
