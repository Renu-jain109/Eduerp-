import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PermissionService, EffectivePermissions } from './permission.service';
import { CanDirective } from '../../shared/can.directive';

const matrix = (o: Partial<EffectivePermissions> = {}): EffectivePermissions => ({
  role: 'admin', enforced: true, protectedGroups: ['roles_permissions', 'user_accounts', 'system_settings', 'dashboard'],
  groups: { departments: { view: true, create: false, edit: true, delete: false } }, ...o,
});

@Component({ imports: [CanDirective], template: `<button *appCan="'departments:create'" id="add">Add</button><button *appCan="'departments:edit'" id="edit">Edit</button>` })
class Host {}

describe('PermissionService', () => {
  let service: PermissionService;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(PermissionService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('keeps groups outside the server catalogue visible (their migration is not applied yet)', () => {
    service.permissions.set(matrix({ catalogue: ['departments'] }));
    expect(service.can('payment_history', 'view')).toBe(true);
    expect(service.canOpenPath('/admin/payment-history')).toBe(true);
    expect(service.can('departments', 'create')).toBe(false);
  });

  it('supports approve, publish and export as separate actions', () => {
    service.permissions.set(matrix({ groups: { results: { view: true, edit: true, approve: false, publish: true, export: false } } }));
    expect(service.can('results', 'publish')).toBe(true);
    expect(service.can('results', 'approve')).toBe(false);
    expect(service.can('results', 'export')).toBe(false);
  });

  it('shows everything until permissions load, and when the role is not configured', () => {
    expect(service.can('departments', 'delete')).toBe(true);
    service.permissions.set(matrix({ enforced: false, groups: {} }));
    expect(service.can('students', 'delete')).toBe(true);
  });

  it('follows the matrix when enforced and always keeps protected groups', () => {
    service.permissions.set(matrix());
    expect(service.can('departments', 'view')).toBe(true);
    expect(service.can('departments', 'create')).toBe(false);
    expect(service.can('students', 'view')).toBe(false);
    expect(service.can('roles_permissions', 'delete')).toBe(true);
  });

  it('hides nav paths the role cannot view and keeps unknown paths', () => {
    service.permissions.set(matrix());
    expect(service.canOpenPath('/admin/departments')).toBe(true);
    expect(service.canOpenPath('/admin/students')).toBe(false);
    expect(service.canOpenPath('/admin/roles-permissions')).toBe(true);
    expect(service.canOpenPath('/admin/something-new')).toBe(true);
    expect(service.canOpenPath(undefined)).toBe(true);
  });

  it('loads once per user, reloads when forced, and falls back to show-all on error', () => {
    service.refresh(7);
    service.refresh(7);
    http.expectOne((r) => r.url.endsWith('/permissions/me')).flush({ success: true, data: matrix() });
    expect(service.can('students', 'view')).toBe(false);
    service.refresh(7, true);
    http.expectOne((r) => r.url.endsWith('/permissions/me')).flush({}, { status: 500, statusText: 'err' });
    expect(service.permissions()).toBeNull();
    expect(service.can('students', 'view')).toBe(true);
  });

  it('*appCan shows and hides action buttons as permissions change', () => {
    const fixture = TestBed.createComponent(Host);
    service.permissions.set(matrix());
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('#add')).toBeNull();
    expect(el.querySelector('#edit')).not.toBeNull();
    service.permissions.set(matrix({ groups: { departments: { view: true, create: true, edit: false } } }));
    fixture.detectChanges();
    expect(el.querySelector('#add')).not.toBeNull();
    expect(el.querySelector('#edit')).toBeNull();
  });
});
