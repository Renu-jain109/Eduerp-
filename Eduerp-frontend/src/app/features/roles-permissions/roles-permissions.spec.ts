import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { RolesPermissions } from './roles-permissions';

const page = (data: unknown[] = [], total = data.length) => ({ success: true, data, pagination: { page: 1, limit: 5, total, totalPages: Math.max(1, Math.ceil(total / 5)) } });

describe('RolesPermissions', () => {
  let http: HttpTestingController;
  let c: RolesPermissions;
  let fixture: any;

  const flushInit = (roles: unknown[] = []) => {
    http.expectOne(r => r.url.endsWith('/roles-permissions/summary')).flush({ success: true, data: { total_roles: 4, active_roles: 4, permission_groups: 26, assigned_users: 9 } });
    http.expectOne(r => r.url.endsWith('/roles-permissions') && r.method === 'GET').flush(page(roles));
    http.expectOne(r => r.url.endsWith('/roles-permissions/matrix')).flush({ success: true, data: { roles: [], rows: [] } });
    http.expectOne(r => r.url.includes('/roles-permissions/activity')).flush({ success: true, data: [] });
  };

  beforeEach(async () => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    await TestBed.configureTestingModule({ imports: [RolesPermissions], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(RolesPermissions);
    c = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  it('loads everything from the API and renders no built-in sample rows', () => {
    flushInit();
    fixture.detectChanges();
    expect(c.summary()?.total_roles).toBe(4);
    expect(c.roles()).toEqual([]);
    expect(fixture.nativeElement.textContent).toContain('No roles defined yet');
  });

  it('sends filters and sort as query parameters and resets to page 1', () => {
    flushInit();
    c.page.set(3);
    c.setFilter('status', 'inactive');
    const req = http.expectOne(r => r.url.endsWith('/roles-permissions') && r.method === 'GET');
    expect(req.request.params.get('status')).toBe('inactive');
    expect(req.request.params.get('page')).toBe('1');
    expect(req.request.params.get('sortBy')).toBe('updated');
    req.flush(page());
  });

  it('shows the server error and keeps the table empty when loading fails', () => {
    http.expectOne(r => r.url.endsWith('/roles-permissions/summary')).flush({}, { status: 500, statusText: 'x' });
    http.expectOne(r => r.url.endsWith('/roles-permissions') && r.method === 'GET').flush({ success: false, message: 'Roles unavailable.' }, { status: 500, statusText: 'x' });
    http.expectOne(r => r.url.endsWith('/roles-permissions/matrix')).flush({}, { status: 500, statusText: 'x' });
    http.expectOne(r => r.url.includes('/roles-permissions/activity')).flush({}, { status: 500, statusText: 'x' });
    expect(c.error()).toBe('Roles unavailable.');
    expect(c.roles()).toEqual([]);
  });

  it('keeps view access consistent when toggling permission cells', () => {
    flushInit();
    const row = { group_id: 1, code: 'a', name: 'A', category: 'X', can_view: false, can_create: false, can_edit: false, can_delete: false };
    c.draft.set([row]);
    c.toggleCell(row, 'can_edit');
    expect(c.draft()[0].can_view).toBe(true);
    expect(c.draft()[0].can_edit).toBe(true);
    c.toggleCell(c.draft()[0], 'can_view');
    expect(c.draft()[0]).toMatchObject({ can_view: false, can_edit: false, can_create: false, can_delete: false });
  });

  it('validates the role form and posts a new role', () => {
    flushInit();
    c.openForm();
    c.save();
    expect(c.formError()).toBe('Please correct the highlighted fields.');
    c.form.patchValue({ name: 'Exam Officer', scope: 'examination' });
    c.save();
    const req = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/roles-permissions'));
    expect(req.request.body).toMatchObject({ name: 'Exam Officer', scope: 'examination', status: 'active' });
    req.flush({ success: false, message: 'A role with this name already exists.' }, { status: 409, statusText: 'Conflict' });
    expect(c.formError()).toBe('A role with this name already exists.');
    expect(c.saving()).toBe(false);
  });

  it('system roles only send description and status when edited', () => {
    flushInit();
    const sys = { id: 1, name: 'Administrator', description: 'd', scope: 'system_wide', status: 'active', is_system: true, users_assigned: 0, permission_count: 0, updated_at: '', updated_by_name: 'System' } as any;
    c.openForm(sys);
    c.form.patchValue({ description: 'New text' });
    c.save();
    const req = http.expectOne(r => r.method === 'PATCH' && r.url.endsWith('/roles-permissions/1'));
    expect(req.request.body).toEqual({ description: 'New text', status: 'active' });
    req.flush({ success: false, message: 'x' }, { status: 400, statusText: 'x' });
  });

  it('warns before restricting a never-configured system role and saves on the second click', () => {
    flushInit();
    const faculty = { id: 2, name: 'Faculty', description: '', scope: 'academic', status: 'active', is_system: true, users_assigned: 0, permission_count: 0, updated_at: '', updated_by_name: 'System' } as any;
    c.openPermissions(faculty);
    fixture.detectChanges();
    expect(c.unconfiguredRole()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('currently uses its default access');
    http.expectOne(r => r.url.endsWith('/roles-permissions/2')).flush({ success: true, data: { ...faculty, permissions: [
      { group_id: 1, code: 'departments', name: 'Departments', category: 'Academic Management', can_view: false, can_create: false, can_edit: false, can_delete: false },
    ] } });
    fixture.detectChanges();
    c.savePermissions();
    http.expectNone(r => r.method === 'PUT');
    expect(c.formError()).toContain('Saving will restrict');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Confirm & Save Permissions');
    c.toggleCell(c.draft()[0], 'can_view');
    c.savePermissions();
    const req = http.expectOne(r => r.method === 'PUT' && r.url.includes('/roles-permissions/2/'));
    expect(req.request.body).toMatchObject({ permissions: [{ group_id: 1, can_view: true }] });
    req.flush({ success: true });
    flushInit();
    expect(c.permArmed()).toBe(false);
  });

  it('does not warn again for a role that is already configured', () => {
    flushInit();
    const faculty = { id: 2, name: 'Faculty', description: '', scope: 'academic', status: 'active', is_system: true, users_assigned: 0, permission_count: 4, updated_at: '', updated_by_name: 'System' } as any;
    c.openPermissions(faculty);
    fixture.detectChanges();
    expect(c.unconfiguredRole()).toBe(false);
    expect(fixture.nativeElement.textContent).not.toContain('currently keeps its default access');
    http.expectOne(r => r.url.endsWith('/roles-permissions/2')).flush({ success: true, data: { ...faculty, permissions: [
      { group_id: 1, code: 'departments', name: 'Departments', category: 'Academic Management', can_view: false, can_create: false, can_edit: false, can_delete: false },
    ] } });
    fixture.detectChanges();
    c.savePermissions();
    const req = http.expectOne(r => r.method === 'PUT' && r.url.includes('/roles-permissions/2/'));
    expect(req.request.body).toMatchObject({ permissions: [{ group_id: 1, can_view: false }] });
    req.flush({ success: true });
    flushInit();
  });
});
