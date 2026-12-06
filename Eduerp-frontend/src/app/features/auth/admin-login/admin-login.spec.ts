import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { AdminLogin } from './admin-login';

describe('AdminLogin', () => {
  let component: AdminLogin;
  let fixture: ComponentFixture<AdminLogin>;
  let http: HttpTestingController;
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [AdminLogin], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    fixture = TestBed.createComponent(AdminLogin);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });
  afterEach(() => http.verify());
  it('validates the form before making a request', () => {
    component.signIn();
    expect(component.form.invalid).toBe(true);
    http.expectNone(request => request.url.endsWith('/login'));
  });
  it('submits the admin role and shows authentication errors', () => {
    component.form.setValue({ identifier: 'admin@example.invalid', password: 'test-password' });
    component.signIn();
    const req = http.expectOne(request => request.url.endsWith('/api/auth/login'));
    expect(req.request.body.role).toBe('admin');
    expect(req.request.withCredentials).toBe(true);
    req.flush({ success: false }, { status: 401, statusText: 'Unauthorized' });
    expect(component.message()).toContain('Invalid credentials');
    expect(component.loading()).toBe(false);
  });
  it('redirects an authenticated admin and prevents duplicate submissions', () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    component.form.setValue({ identifier: ' admin@example.invalid ', password: 'test-password' });
    component.signIn();
    component.signIn();
    const req = http.expectOne(request => request.url.endsWith('/api/auth/login'));
    expect(req.request.body).toEqual({ role: 'admin', identifier: 'admin@example.invalid', password: 'test-password' });
    req.flush({ success: true, user: { id: 1, name: 'Admin', role: 'admin' } });
    expect(navigate).toHaveBeenCalledWith(['/admin/dashboard']);
    expect(component.loading()).toBe(false);
  });
  it('rejects a blank identifier', () => {
    component.form.setValue({ identifier: '   ', password: 'test-password' });
    component.signIn();
    http.expectNone(request => request.url.endsWith('/login'));
  });
});
