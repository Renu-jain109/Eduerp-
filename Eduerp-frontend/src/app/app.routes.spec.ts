import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { routes } from './app.routes';

describe('app routes', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter(routes)] }));

  it('resolves /admin/login (guard and sign-out target) to the admin sign-in page', async () => {
    const router = TestBed.inject(Router);
    expect(await router.navigateByUrl('/admin/login')).toBe(true);
    expect(router.url).toBe('/admin');
  });

  it('has a sign-in route for every role the auth guard can redirect to', () => {
    const paths = routes.map(r => r.path);
    expect(paths).toContain('admin');
    expect(paths).toContain('student/login');
    expect(paths).toContain('faculty/login');
  });
});
