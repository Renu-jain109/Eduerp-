import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { apiCredentialsInterceptor } from './api-credentials.interceptor';
import { API_BASE_URL } from '../api-config';
import { AuthService } from '../services/auth.service';

describe('apiCredentialsInterceptor', () => {
  let http: HttpClient;
  let ctrl: HttpTestingController;
  let router: Router;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(withInterceptors([apiCredentialsInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpClient);
    ctrl = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
  });
  afterEach(() => ctrl.verify());

  it('sends the session cookie to our own API', () => {
    http.get(`${API_BASE_URL}/faculty-calendar`).subscribe();
    expect(ctrl.expectOne(`${API_BASE_URL}/faculty-calendar`).request.withCredentials).toBe(true);
  });

  it('does not send credentials to other origins', () => {
    http.get('https://example.com/data').subscribe();
    expect(ctrl.expectOne('https://example.com/data').request.withCredentials).toBe(false);
  });

  it('on 401 from a portal page, clears the user and goes to that portal login', () => {
    const auth = TestBed.inject(AuthService);
    auth.user.set({ id: 1, name: 'F', role: 'faculty' });
    vi.spyOn(router, 'url', 'get').mockReturnValue('/faculty/my-students');
    const nav = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    let status = 0;
    http.get(`${API_BASE_URL}/faculty-classes/students`).subscribe({ error: e => (status = e.status) });
    ctrl.expectOne(`${API_BASE_URL}/faculty-classes/students`).flush({ message: 'Authentication required.' }, { status: 401, statusText: 'Unauthorized' });
    expect(status).toBe(401);
    expect(auth.user()).toBeNull();
    expect(nav).toHaveBeenCalledWith('/faculty/login');
  });

  it('does not redirect for auth endpoints or a 403', () => {
    vi.spyOn(router, 'url', 'get').mockReturnValue('/faculty/my-students');
    const nav = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    http.get(`${API_BASE_URL}/auth/me`).subscribe({ error: () => {} });
    ctrl.expectOne(`${API_BASE_URL}/auth/me`).flush({}, { status: 401, statusText: 'Unauthorized' });
    http.get(`${API_BASE_URL}/faculty-classes`).subscribe({ error: () => {} });
    ctrl.expectOne(`${API_BASE_URL}/faculty-classes`).flush({}, { status: 403, statusText: 'Forbidden' });
    expect(nav).not.toHaveBeenCalled();
  });
});
