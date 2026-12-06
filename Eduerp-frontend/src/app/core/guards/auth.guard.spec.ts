import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, provideRouter } from '@angular/router';
import { firstValueFrom, of, Observable } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { authGuard } from './auth.guard';

describe('authGuard', () => {
  const auth = { restore: vi.fn() };
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: AuthService, useValue: auth }] }));
  async function check(user: unknown, role = 'student') {
    auth.restore.mockReturnValue(of(user));
    const route = { data: { role } } as unknown as ActivatedRouteSnapshot;
    const result = TestBed.runInInjectionContext(() => authGuard(route, {} as RouterStateSnapshot));
    return firstValueFrom(result as Observable<unknown>);
  }
  it('allows the matching role', async () => expect(await check({ role: 'student' })).toBe(true));
  it('redirects unauthenticated and cross-role users', async () => {
    const router = TestBed.inject(Router);
    expect(router.serializeUrl(await check(null) as never)).toBe('/student/login');
    expect(router.serializeUrl(await check({ role: 'faculty' }) as never)).toBe('/faculty/dashboard');
  });
  it('allows only administrators to access the admin dashboard', async () => {
    const router = TestBed.inject(Router);
    expect(await check({ role: 'admin' }, 'admin')).toBe(true);
    expect(router.serializeUrl(await check(null, 'admin') as never)).toBe('/admin/login');
    for (const role of ['student', 'faculty', 'parent']) {
      expect(router.serializeUrl(await check({ role }, 'admin') as never)).toBe(`/${role}/dashboard`);
    }
  });
});
