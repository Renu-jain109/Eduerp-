import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AcademicYears } from './academic-years';
import { SuccessToastService } from '../../shared/success-toast';

describe('AcademicYears', () => {
  let fixture: ComponentFixture<AcademicYears>; let http: HttpTestingController;
  const page = (data: unknown[], total: number, pageNumber = 1, limit = 10) => ({ success: true, data, pagination: { page: pageNumber, limit, total, totalPages: Math.ceil(total / limit) } });
  const row = { id: 1, name: '2026-2027', start_date: '2026-11-01', end_date: '2027-10-31', status: 'active' as const, is_current: true };
  const directory = () => http.expectOne(request => request.url.endsWith('/academic-years') && request.params.get('limit') === '10');
  const currentLookup = (current: typeof row | null) => http.expectOne(r => r.method === 'GET' && r.params.get('is_current') === 'true').flush(page(current ? [current] : [], current ? 1 : 0, 1, 1));
  function summary(): void {
    http.expectOne(r => r.url.endsWith('/academic-years') && r.params.get('limit') === '1' && !r.params.has('status') && !r.params.has('is_current')).flush(page([], 31));
    http.expectOne(r => r.url.endsWith('/academic-years') && r.params.get('status') === 'active').flush(page([], 25));
    http.expectOne(r => r.url.endsWith('/academic-years') && r.params.get('is_current') === 'true').flush(page([row], 1));
  }
  beforeEach(async () => { await TestBed.configureTestingModule({ imports: [AcademicYears], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents(); http = TestBed.inject(HttpTestingController); vi.spyOn(TestBed.inject(SuccessToastService), 'success').mockImplementation(() => {}); fixture = TestBed.createComponent(AcademicYears); });
  afterEach(() => http.verify());
  for (const scenario of [
    { name: 'creates the first current year without confirmation', editing: null, current: null, confirm: false },
    { name: 'confirms before creating a year that replaces the current year', editing: null, current: row, confirm: true },
    { name: 'confirms before making a different existing year current', editing: { ...row, id: 2, is_current: false }, current: row, confirm: true },
    { name: 'edits the existing current year without replacement confirmation', editing: row, current: row, confirm: false },
  ]) {
    it(scenario.name, () => {
      directory().flush(page([], 0)); summary(); fixture.detectChanges();
      const dialogs = fixture.nativeElement.querySelectorAll('dialog');
      for (const dialog of dialogs) { dialog.showModal = vi.fn(); dialog.close = vi.fn(); }
      const component = fixture.componentInstance;
      if (scenario.editing) component.openForm(scenario.editing);
      else component.form.patchValue({ name: '2028-2029', start_date: '2028-01-01', end_date: '2029-01-01', status: 'active', is_current: true });
      component.form.controls.is_current.setValue(true);
      component.save(); currentLookup(scenario.current);
      expect(dialogs[3].showModal).toHaveBeenCalledTimes(scenario.confirm ? 1 : 0);
      if (scenario.confirm) {
        http.expectNone(r => r.method === 'POST' || r.method === 'PATCH');
        component.confirmCurrent();
      }
      const request = http.expectOne(r => r.method === (scenario.editing ? 'PATCH' : 'POST'));
      expect(request.request.body.is_current).toBe(true);
      request.flush({ success: false, message: 'Not saved' });
    });
  }
  it('does not save when the current-year lookup fails', () => {
    directory().flush(page([], 0)); summary(); fixture.detectChanges();
    const component = fixture.componentInstance;
    component.form.patchValue({ name: '2028-2029', start_date: '2028-01-01', end_date: '2029-01-01', status: 'active', is_current: true });
    component.save();
    http.expectOne(r => r.params.get('is_current') === 'true').flush({}, { status: 503, statusText: 'Unavailable' });
    http.expectNone(r => r.method === 'POST' || r.method === 'PATCH');
    expect(component.formError()).toContain('Unable to verify');
  });
  it('sets an existing year current without replacement confirmation when none is current', () => {
    const target = { ...row, is_current: false };
    directory().flush(page([target], 1)); summary(); fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelectorAll('dialog')[3] as HTMLDialogElement;
    dialog.showModal = vi.fn(); dialog.close = vi.fn();
    fixture.componentInstance.requestCurrent(target); currentLookup(null);
    expect(dialog.showModal).not.toHaveBeenCalled();
    http.expectOne(r => r.method === 'PATCH' && r.url.endsWith('/academic-years/1')).flush({ success: false, message: 'Not saved' });
    expect(fixture.componentInstance.error()).toBe('Not saved');
  });
  it('calculates leap-year duration and warns about a mismatched year name', () => {
    directory().flush(page([row], 1)); summary();
    expect(fixture.componentInstance.listDuration({ ...row, start_date: '2027-07-01', end_date: '2028-06-30' })).toBe('12 months (366 days)');
    expect(fixture.componentInstance.nameDateMismatch('2025-2026', '2025-09-01', '2027-09-01')).toBe(true);
    expect(fixture.componentInstance.nameDateMismatch('2025-2026', '2025-09-01', '2026-09-01')).toBe(false);
  });
  it('switches between list, grid and timeline without requesting another page and keeps archive and restore actions', () => {
    directory().flush(page([row, { ...row, id: 2, name: '2025-2026', status: 'inactive', is_current: false }], 2)); summary(); fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelectorAll('.record-row').length).toBe(2);
    (host.querySelectorAll('.view-switch button')[1] as HTMLButtonElement).click(); fixture.detectChanges();
    expect(host.querySelectorAll('.year-card').length).toBe(2);
    const detail = host.querySelector('dialog') as HTMLDialogElement; detail.showModal = vi.fn();
    (host.querySelector('.year-card .details-button') as HTMLButtonElement).click(); fixture.detectChanges();
    expect(detail.textContent).toContain('Deactivate');
    fixture.componentInstance.openForm({ ...row, id: 2, status: 'inactive', is_current: false }, true); fixture.detectChanges();
    expect(detail.textContent).toContain('Activate');
    (host.querySelectorAll('.view-switch button')[2] as HTMLButtonElement).click(); fixture.detectChanges();
    expect(host.querySelector('.timeline-view')).toBeTruthy(); expect(host.querySelectorAll('.year-card').length).toBe(2);
  });
  it('shows initial skeletons, renders zero and keeps values on a failed background refresh', () => {
    directory().flush(page([], 0)); fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.summary .summary-skeleton').length).toBe(4);
    expect(fixture.nativeElement.querySelector('.summary').textContent).not.toContain('Unavailable');
    http.expectOne(r => r.params.get('limit') === '1' && !r.params.has('status') && !r.params.has('is_current')).flush(page([], 0));
    http.expectOne(r => r.params.get('status') === 'active').flush(page([], 0));
    http.expectOne(r => r.params.get('is_current') === 'true').flush(page([], 0));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.summary').textContent).toContain('Not set');
    expect(fixture.componentInstance.institutionalTotal()).toBe(0);
    fixture.componentInstance.refreshSummary(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.summary .summary-skeleton').length).toBe(0);
    http.expectOne(r => r.params.get('limit') === '1' && !r.params.has('status') && !r.params.has('is_current')).flush({}, { status: 500, statusText: 'Error' });
    http.expectOne(r => r.params.get('status') === 'active').flush(page([], 0));
    http.expectOne(r => r.params.get('is_current') === 'true').flush(page([], 0));
    fixture.detectChanges();
    expect(fixture.componentInstance.institutionalTotal()).toBe(0);
    expect(fixture.componentInstance.summaryError()).toBe(true);
  });
  it('shows unavailable data and disables backend operations when the API is missing', () => {
    directory().flush({}, { status: 404, statusText: 'Not Found' }); summary(); fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Academic years unavailable');
    expect(element.querySelector('.dialog-actions button:disabled')).toBeTruthy();
    expect(element.querySelector('input:disabled')).toBeTruthy();
  });
  it('shows institution-wide totals independent of directory filters', () => {
    directory().flush(page([row], 1)); summary(); fixture.detectChanges();
    expect(fixture.componentInstance.institutionalTotal()).toBe(31);
    expect(fixture.componentInstance.activeTotal()).toBe(25);
    expect(fixture.componentInstance.currentYear()).toBe('2026-2027');
    fixture.componentInstance.setSearch('filtered'); fixture.componentInstance.applyFilters();
    const request = directory(); expect(request.request.params.get('search')).toBe('filtered'); request.flush(page([], 0));
    expect(fixture.componentInstance.institutionalTotal()).toBe(31);
  });
  it('sets an active year as current through the existing API and refreshes summaries', () => {
    const target = { ...row, id: 2, name: '2027-2028', is_current: false };
    directory().flush(page([target], 1)); summary(); fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('.set-current') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    const confirmation = fixture.nativeElement.querySelectorAll('dialog')[3] as HTMLDialogElement;
    confirmation.showModal = vi.fn(); confirmation.close = vi.fn();
    button.click();
    currentLookup(row);
    http.expectNone(r => r.method === 'PATCH');
    fixture.componentInstance.confirmCurrent();
    const update = http.expectOne(r => r.method === 'PATCH' && r.url.endsWith('/academic-years/2'));
    expect(update.request.body).toEqual({ is_current: true });
    update.flush({ success: true, message: 'Updated', data: { ...target, is_current: true } });
    directory().flush(page([{ ...target, is_current: true }], 1)); summary();
    fixture.componentInstance.setCurrent({ ...target, status: 'inactive' });
    http.expectNone(r => r.method === 'PATCH');
  });
  it('uses date-only strings without timezone conversion in edit requests', () => {
    directory().flush(page([row], 1)); summary(); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('01 Nov 2026');
    fixture.nativeElement.querySelector('dialog').showModal = vi.fn();
    fixture.componentInstance.openForm(row);
    expect(fixture.componentInstance.form.controls.start_date.value).toBe('2026-11-01');
    fixture.componentInstance.save();
    currentLookup(row);
    const update = http.expectOne(request => request.method === 'PATCH' && request.url.endsWith('/academic-years/1'));
    expect(update.request.body.start_date).toBe('2026-11-01'); expect(update.request.body.end_date).toBe('2027-10-31');
    update.flush({ success: false, message: 'No change' });
  });
  it('shows academic year details without form controls in view mode', () => {
    directory().flush(page([row], 1)); summary(); fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    dialog.showModal = vi.fn(); fixture.componentInstance.openForm(row, true); fixture.detectChanges();
    expect(dialog.querySelector('input, select, textarea')).toBeNull();
    expect(dialog.textContent).toContain('01 Nov 2026');
    expect(dialog.textContent).toContain('31 Oct 2027');
  });
  it('rejects ambiguous server timestamps rather than editing the wrong date', () => {
    const timestamp = { ...row, start_date: '2026-10-31T18:30:00.000Z' };
    directory().flush(page([timestamp], 1)); summary(); fixture.detectChanges();
    expect(fixture.componentInstance.datesSafe(timestamp)).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('timestamps');
    expect(fixture.nativeElement.querySelector('.row-actions button')?.disabled).toBe(true);
  });
  it('validates ranges and reports backend field errors', () => {
    directory().flush(page([row], 1)); summary(); fixture.detectChanges();
    const component = fixture.componentInstance;
    component.form.patchValue({ name: '2026-2027', start_date: '2026-08-01', end_date: '2026-07-01' });
    expect(component.invalidDateRange).toBe(true); component.save();
    http.expectNone(request => request.method === 'POST');
    component.form.patchValue({ end_date: '2027-07-01' }); component.save();
    http.expectOne(request => request.method === 'POST').flush({ message: 'Validation failed', errors: [{ field: 'name', message: 'Name already exists.' }] }, { status: 409, statusText: 'Conflict' });
    expect(component.formError()).toContain('Name already exists.');
    expect(TestBed.inject(SuccessToastService).success).not.toHaveBeenCalled();
  });
  it('blocks inactive current years without hiding inconsistent server values', () => {
    const inconsistent = { ...row, status: 'inactive' as const, is_current: true };
    directory().flush(page([inconsistent], 1));
    http.expectOne(r => r.params.get('limit') === '1' && !r.params.has('status') && !r.params.has('is_current')).flush(page([], 31));
    http.expectOne(r => r.params.get('status') === 'active').flush(page([], 25));
    http.expectOne(r => r.params.get('is_current') === 'true').flush(page([inconsistent], 1));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Inactive current year');
    expect(fixture.nativeElement.textContent).toContain('server reports an inactive academic year as current');
    fixture.componentInstance.form.patchValue({ name: 'Test', start_date: '2026-01-01', end_date: '2027-01-01', status: 'inactive', is_current: true });
    expect(fixture.componentInstance.invalidCurrentStatus).toBe(true);
    fixture.componentInstance.save();
    http.expectNone(request => request.method === 'POST' || request.method === 'PATCH');
  });
  it('clears and disables current when the user selects inactive', () => {
    directory().flush(page([row], 1)); summary(); fixture.detectChanges();
    fixture.componentInstance.form.patchValue({ status: 'active', is_current: true });
    fixture.detectChanges();
    const status = fixture.nativeElement.querySelector('#year-status') as HTMLSelectElement;
    status.value = 'inactive'; status.dispatchEvent(new Event('change')); fixture.detectChanges();
    expect(fixture.componentInstance.form.controls.is_current.value).toBe(false);
    expect((fixture.nativeElement.querySelector('input[formControlName="is_current"]') as HTMLInputElement).disabled).toBe(true);
  });
  it('shows archive for active records and restore for inactive records', () => {
    directory().flush(page([row, { ...row, id: 2, status: 'inactive', is_current: false }], 2)); summary(); fixture.detectChanges();
    const rows = fixture.nativeElement.querySelectorAll('tbody tr') as NodeListOf<HTMLTableRowElement>;
    expect(rows[0].querySelector('.archive')).toBeTruthy();
    expect(rows[0].querySelector('.restore')).toBeNull();
    expect(rows[1].querySelector('.archive')).toBeNull();
    expect((rows[1].querySelector('.restore') as HTMLButtonElement).disabled).toBe(false);
  });
  it('restores an inactive year and refreshes the directory and all summaries', async () => {
    const inactive = { ...row, status: 'inactive' as const, is_current: false };
    directory().flush(page([inactive], 1)); summary(); fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelectorAll('dialog')[2] as HTMLDialogElement;
    dialog.showModal = vi.fn(); dialog.close = vi.fn();
    (fixture.nativeElement.querySelector('.action.restore') as HTMLButtonElement).click();
    expect(dialog.showModal).toHaveBeenCalled();
    fixture.componentInstance.restore();
    expect(fixture.componentInstance.saving()).toBe(true);
    const request = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/academic-years/1/restore'));
    expect(request.request.body).toBeNull();
    expect(request.request.withCredentials).toBe(true);
    fixture.componentInstance.restore();
    http.expectNone(r => r.method === 'POST' && r.url.endsWith('/restore'));
    request.flush({ success: true, message: 'Academic year restored.', data: { ...inactive, status: 'active' } });
    directory().flush(page([{ ...inactive, status: 'active' }], 1)); summary();
    await fixture.whenStable();
    expect(dialog.close).toHaveBeenCalled();
    expect(TestBed.inject(SuccessToastService).success).toHaveBeenCalledExactlyOnceWith('Academic year activated successfully.');
    expect(fixture.componentInstance.items()[0].is_current).toBe(false);
  });
  it('displays restore failures and keeps the dialog open', () => {
    const inactive = { ...row, status: 'inactive' as const, is_current: false };
    directory().flush(page([inactive], 1)); summary(); fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelectorAll('dialog')[2] as HTMLDialogElement;
    dialog.showModal = vi.fn(); dialog.close = vi.fn();
    fixture.componentInstance.confirmRestore(inactive); fixture.componentInstance.restore();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/restore')).flush({ success: false, message: 'Restore failed.' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(dialog.textContent).toContain('Restore failed.');
    expect(dialog.close).not.toHaveBeenCalled();
    expect(fixture.componentInstance.saving()).toBe(false);
    expect(TestBed.inject(SuccessToastService).success).not.toHaveBeenCalled();
  });
  it('prevents restoring an inactive record already flagged as current', () => {
    const inconsistent = { ...row, status: 'inactive' as const, is_current: true };
    directory().flush(page([inconsistent], 1)); summary(); fixture.detectChanges();
    expect((fixture.nativeElement.querySelector('.action.restore') as HTMLButtonElement).disabled).toBe(true);
    fixture.componentInstance.confirmRestore(inconsistent); fixture.componentInstance.restore();
    http.expectNone(r => r.method === 'POST' && r.url.endsWith('/restore'));
  });
  it('refreshes directory and summaries immediately after create and clears incompatible filters', async () => {
    directory().flush(page([], 0)); summary(); fixture.detectChanges();
    fixture.nativeElement.querySelector('dialog').close = vi.fn();
    const component = fixture.componentInstance;
    component.search.set('old'); component.status.set('inactive'); component.page.set(2);
    component.form.patchValue({ name: '2028-2029', start_date: '2028-01-01', end_date: '2029-01-01', status: 'active', is_current: false });
    component.save();
    http.expectOne(request => request.method === 'POST').flush({ success: true, message: 'Created', data: { id: 2 } });
    const refreshed = directory();
    expect(refreshed.request.params.get('page')).toBe('1');
    expect(refreshed.request.params.get('sortBy')).toBe('created_at');
    expect(refreshed.request.params.has('search')).toBe(false);
    expect(refreshed.request.params.has('status')).toBe(false);
    refreshed.flush(page([{ ...row, id: 2, name: '2028-2029' }], 1)); summary();
    await fixture.whenStable();
    expect(TestBed.inject(SuccessToastService).success).toHaveBeenCalledExactlyOnceWith('Academic year created successfully.');
    expect(fixture.nativeElement.textContent).toContain('2028-2029');
    expect(component.institutionalTotal()).toBe(31);
  });
  it('refreshes directory and summaries immediately after edit', async () => {
    directory().flush(page([row], 1)); summary(); fixture.detectChanges();
    fixture.nativeElement.querySelector('dialog').showModal = vi.fn();
    fixture.nativeElement.querySelector('dialog').close = vi.fn();
    const component = fixture.componentInstance;
    component.openForm(row); component.form.patchValue({ name: '2026-2027' }); component.save(); currentLookup(row);
    http.expectOne(request => request.method === 'PATCH').flush({ success: true, message: 'Updated', data: row });
    directory().flush(page([{ ...row, name: '2026-2027' }], 1)); summary();
    await fixture.whenStable();
    expect(TestBed.inject(SuccessToastService).success).toHaveBeenCalledExactlyOnceWith('Academic year updated successfully.');
    expect(component.items()[0].name).toBe('2026-2027');
    expect(fixture.nativeElement.textContent).toContain('2026-2027');
    expect(component.institutionalTotal()).toBe(31);
  });
  it('refreshes both directory and institution-wide summaries after archive', async () => {
    directory().flush(page([row], 1)); summary(); fixture.detectChanges();
    const dialogs = fixture.nativeElement.querySelectorAll('dialog');
    dialogs[1].showModal = vi.fn(); dialogs[1].close = vi.fn();
    fixture.componentInstance.confirmArchive(row);
    fixture.componentInstance.archive();
    const request = http.expectOne(request => request.method === 'DELETE' && request.url.endsWith('/academic-years/1'));
    expect(request.request.body).toBeNull();
    request.flush({ success: true, message: 'Academic year archived.' });
    directory().flush(page([], 0)); summary();
    await fixture.whenStable();
    expect(TestBed.inject(SuccessToastService).success).toHaveBeenCalledExactlyOnceWith('Academic year deactivated successfully.');
    expect(fixture.nativeElement.textContent).toContain('No academic years found');
  });
  it('keeps the newest filtered result when an earlier request finishes late', () => {
    const first = directory(); summary(); fixture.componentInstance.setSearch('new'); fixture.componentInstance.applyFilters();
    const second = directory(); expect(second.request.params.get('search')).toBe('new');
    second.flush(page([{ ...row, id: 2, name: 'New result' }], 1)); first.flush(page([], 0));
    expect(fixture.componentInstance.items()[0].name).toBe('New result');
  });
  it('sends status, sort and pagination changes to the list endpoint', () => {
    directory().flush(page([row], 25)); summary();
    const component = fixture.componentInstance;
    component.setStatus('active');
    let request = directory();
    expect(request.request.params.get('status')).toBe('active');
    request.flush(page([row], 25));
    component.setSort('name');
    request = directory();
    expect(request.request.params.get('sortBy')).toBe('name');
    request.flush(page([row], 25));
    component.changePage(1);
    request = directory();
    expect(request.request.params.get('page')).toBe('2');
    request.flush(page([row], 25, 2));
    expect(component.page()).toBe(2);
  });
  it('navigates between server pages and resets on search, filter and sort', () => {
    directory().flush(page([row], 25)); summary(); fixture.detectChanges();
    const footer = fixture.nativeElement.querySelector('.table-footer') as HTMLElement;
    const buttons = footer.querySelectorAll('button');
    expect(footer.textContent).toContain('of 25 academic years');
    expect(footer.textContent).toContain('Page 1 of 3');
    expect(buttons[0].disabled).toBe(true);
    buttons[1].click();
    let request = directory(); expect(request.request.params.get('page')).toBe('2');
    request.flush(page([row], 25, 2)); fixture.detectChanges();
    expect(footer.textContent).toContain('Page 2 of 3');
    buttons[0].click(); request = directory(); expect(request.request.params.get('page')).toBe('1');
    request.flush(page([row], 25));
    const component = fixture.componentInstance;
    component.page.set(3); component.setSearch('2026'); component.applyFilters();
    request = directory(); expect(request.request.params.get('page')).toBe('1'); expect(request.request.params.get('search')).toBe('2026'); request.flush(page([row], 25));
    component.page.set(3); component.setStatus('active');
    request = directory(); expect(request.request.params.get('page')).toBe('1'); request.flush(page([row], 25));
    component.page.set(3); component.setSort('name');
    request = directory(); expect(request.request.params.get('page')).toBe('1'); request.flush(page([row], 25));
  });
  for (const action of ['edit', 'archive', 'restore'] as const) {
    it(`returns to the last valid page after ${action} reduces matching results`, () => {
      const inactive = { ...row, status: 'inactive' as const, is_current: false };
      directory().flush(page([row], 11)); summary(); fixture.detectChanges();
      const component = fixture.componentInstance;
      component.changePage(1); directory().flush(page([action === 'restore' ? inactive : row], 11, 2));
      const dialogs = fixture.nativeElement.querySelectorAll('dialog');
      for (const dialog of dialogs) { dialog.showModal = vi.fn(); dialog.close = vi.fn(); }
      if (action === 'edit') { component.openForm(row); component.save(); currentLookup(row); }
      else if (action === 'archive') { component.confirmArchive(row); component.archive(); }
      else { component.confirmRestore(inactive); component.restore(); }
      http.expectOne(r => action === 'edit' ? r.method === 'PATCH' : action === 'archive' ? r.method === 'DELETE' : r.method === 'POST' && r.url.endsWith('/restore')).flush({ success: true, message: 'Done' });
      let request = directory(); expect(request.request.params.get('page')).toBe('2');
      request.flush(page([], 5, 2));
      request = directory(); expect(request.request.params.get('page')).toBe('1'); request.flush(page([row], 5)); summary();
      expect(component.page()).toBe(1); expect(component.totalPages()).toBe(1);
    });
  }
  it('resets to page one when a mutation leaves no matching records', () => {
    directory().flush(page([row], 11)); summary(); fixture.detectChanges();
    const component = fixture.componentInstance;
    component.changePage(1); directory().flush(page([row], 11, 2));
    const dialog = fixture.nativeElement.querySelectorAll('dialog')[1]; dialog.showModal = vi.fn(); dialog.close = vi.fn();
    component.confirmArchive(row); component.archive();
    http.expectOne(r => r.method === 'DELETE').flush({ success: true, message: 'Done' });
    directory().flush(page([], 0, 2)); summary(); fixture.detectChanges();
    expect(component.page()).toBe(1);
    expect(fixture.nativeElement.querySelector('.table-footer').textContent).toContain('Page 1 of 1');
  });
  it('does not invent pagination when the service omits contract metadata', () => {
    directory().flush({ success: true, data: [] }); summary(); fixture.detectChanges();
    expect(fixture.componentInstance.serviceAvailable()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('unexpected response');
  });
});
