import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let http: HttpTestingController;
  const user = { id: 1, name: 'Test', role: 'student' as const };
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());
  it('sends credentials and restores state using cookies', () => {
    service.login('student', 'test-id', 'test-password').subscribe();
    const login = http.expectOne(r => r.url.endsWith('/login'));
    expect(login.request.withCredentials).toBe(true);
    expect(login.request.body.identifier).toBe('test-id');
    login.flush({ success: true, user });
    expect(service.user()).toEqual(user);
    service.user.set(null);
    service.restore().subscribe();
    const me = http.expectOne(r => r.url.endsWith('/me'));
    expect(me.request.withCredentials).toBe(true);
    me.flush({ success: true, user });
    expect(service.user()).toEqual(user);
  });
  it('submits activation and clears state after logout', () => {
    service.activate('student', 'test-id', 'test-password', 'test-code').subscribe();
    const activation = http.expectOne(r => r.url.endsWith('/activate'));
    expect(activation.request.body.activationCode).toBe('test-code');
    activation.flush({ success: true, message: 'ok' });
    service.user.set(user);
    service.logout().subscribe();
    const logout = http.expectOne(r => r.url.endsWith('/logout'));
    expect(logout.request.withCredentials).toBe(true);
    logout.flush({ success: true });
    expect(service.user()).toBeNull();
  });
});
