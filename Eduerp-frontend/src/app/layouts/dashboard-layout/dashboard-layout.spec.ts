import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Event as RouterEvent, NavigationCancel, NavigationEnd, Router, provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { AuthService, AuthUser } from '../../core/services/auth.service';
import { DashboardLayout } from './dashboard-layout';
import { routes } from '../../app.routes';

describe('DashboardLayout', () => {
  const user = signal<AuthUser | null>(null);
  const auth = { user, logout: vi.fn() };
  beforeEach(async () => {
    user.set({ id: 1, name: 'Test User', role: 'student' });
    await TestBed.configureTestingModule({
      imports: [DashboardLayout],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: auth }],
    }).compileComponents();
  });
  it('shows the authenticated name, initials and role-specific navigation', () => {
    const fixture = TestBed.createComponent(DashboardLayout); fixture.detectChanges();
    const html = fixture.nativeElement as HTMLElement;
    expect(html.textContent).toContain('Test User');
    expect(html.textContent).toContain('TU');
    // Student groups other than OVERVIEW start collapsed (committed behaviour), so open the one holding My Program.
    expect(html.textContent).not.toContain('My Program');
    fixture.componentInstance.toggleGroup(fixture.componentInstance.sections().find(section => section.label === 'MY ACADEMICS')!); fixture.detectChanges();
    expect(html.textContent).toContain('My Program');
    expect(html.textContent).not.toContain('Departments');
    user.set({ id: 2, name: 'Faculty User', role: 'faculty' }); fixture.detectChanges();
    expect(html.textContent).toContain('My Classes');
    user.set({ id: 4, name: 'Admin User', role: 'admin' }); fixture.detectChanges();
    expect(fixture.componentInstance.sections().length).toBe(9);
    expect(fixture.componentInstance.sections().reduce((count, section) => count + section.items.length, 0)).toBe(45);
    const academic = fixture.componentInstance.sections().find(section => section.label === 'ACADEMIC MANAGEMENT')!;
    fixture.componentInstance.toggleGroup(academic); fixture.detectChanges();
    expect(html.textContent).toContain('Departments');
    fixture.componentInstance.toggleGroup(academic); fixture.detectChanges();
    expect(html.textContent).not.toContain('Departments');
    expect(html.querySelector('button[disabled]')).toBeTruthy();
  });
  it('finds admin modules inside closed groups and keeps semester actions out of the sidebar', () => {
    user.set({ id: 4, name: 'Admin User', role: 'admin' });
    TestBed.inject(Router).resetConfig(routes);
    const fixture = TestBed.createComponent(DashboardLayout);
    fixture.detectChanges();

    const sidebar = (fixture.nativeElement as HTMLElement).querySelector('.sidebar')!;
    const input = sidebar.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'Semesters';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(sidebar.querySelector('a[href="/admin/semesters"]')?.textContent).toContain('Semesters');
    expect(sidebar.textContent).not.toContain('Departments');
    expect(sidebar.textContent).not.toContain('Quick Actions');
    expect(sidebar.textContent).not.toContain('Academic Snapshot');
  });
  it('expands and collapses the admin Overview group with both existing links', () => {
    user.set({ id: 4, name: 'Admin User', role: 'admin' });
    TestBed.inject(Router).resetConfig(routes);
    const fixture = TestBed.createComponent(DashboardLayout);
    fixture.detectChanges();
    const html = fixture.nativeElement as HTMLElement;
    const toggle = html.querySelector<HTMLButtonElement>('.section-toggle[aria-label="OVERVIEW"]')!;
    const group = toggle.closest('.nav-section')!;

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(group.querySelector('a[href="/admin/dashboard"]')?.textContent).toContain('Dashboard');
    expect(group.querySelector('a[href="/admin/activity-history"]')?.textContent).toContain('Recent Activity');

    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(group.querySelector('.section-items')).toBeNull();
  });

  it('toggles the desktop sidebar and mobile drawer', () => {
    const fixture = TestBed.createComponent(DashboardLayout); const component = fixture.componentInstance;
    component.mobile.set(false); component.toggleSidebar(); expect(component.collapsed()).toBe(true);
    component.mobile.set(true); component.toggleSidebar(); expect(component.mobileOpen()).toBe(true);
    component.toggleSidebar(); expect(component.mobileOpen()).toBe(false);
  });
  it('links admin sidebar entries to registered guarded pages', () => {
    user.set({ id: 4, name: 'Admin User', role: 'admin' });
    TestBed.inject(Router).resetConfig(routes);
    const fixture = TestBed.createComponent(DashboardLayout);
    const groups = fixture.componentInstance.sections();
    const items = groups.flatMap(group => group.items);
    expect(groups.map(group => [group.label, group.items.length])).toEqual([
      ['OVERVIEW', 2],
      ['ACADEMIC MANAGEMENT', 10],
      ['PEOPLE MANAGEMENT', 6],
      ['ACADEMIC OPERATIONS', 7],
      ['STUDENT SERVICES', 3],
      ['FEES & FINANCE', 3],
      ['COMMUNICATION', 3],
      ['ANALYTICS & REPORTS', 6],
      ['SYSTEM & SECURITY', 5],
    ]);
    const people = groups.find(group => group.label === 'PEOPLE MANAGEMENT')!;
    expect(people.items.map(item => item.label).slice(1, 4)).toEqual(['Faculty', 'Designations', 'User Accounts']);
    expect(people.items.map(item => item.label)).not.toContain('Parents');
    expect(fixture.componentInstance.isAvailable(people.items[2])).toBe(true);
    expect(items.filter(item => fixture.componentInstance.isAvailable(item))).toHaveLength(45);
    expect(fixture.componentInstance.isAvailable(items.find(item => item.path === '/admin/activity-history')!)).toBe(true);
    expect(fixture.componentInstance.isAvailable(items.find(item => item.path === '/admin/roles-permissions')!)).toBe(true);
    expect(groups.find(group => group.label === 'SYSTEM & SECURITY')?.items.map(item => item.path))
      .toContain('/admin/roles-permissions');
    for (const item of items.filter(item => fixture.componentInstance.isAvailable(item))) {
      const route = routes.find(candidate => '/' + candidate.path === item.path);
      expect(route?.data?.['role']).toBe('admin');
      expect(route?.canActivate?.length).toBeGreaterThan(0);
    }
  });
  it('uses the shared logout and redirects only on success', () => {
    const fixture = TestBed.createComponent(DashboardLayout); const component = fixture.componentInstance;
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    auth.logout.mockReturnValue(of({ success: true })); component.logout();
    expect(navigate).toHaveBeenCalledWith(['/login']);
    auth.logout.mockReturnValue(throwError(() => new Error('failed'))); component.logout();
    expect(component.logoutError()).toContain('Unable to sign out');
    expect(navigate).toHaveBeenCalledTimes(1);
  });
  it('loads the official current year and preserves a viewing selection across layouts', () => {
    user.set({ id: 4, name: 'Admin User', role: 'admin' });
    const http = TestBed.inject(HttpTestingController);
    const flushPermissions = () => http.match(req => req.url.endsWith('/permissions/me')).forEach(req => req.flush({ success: true, data: { role: 'admin', enforced: false, groups: {}, protectedGroups: [] } }));
    const years = [{ id: 1, name: '2025�26' }, { id: 2, name: '2026�27', is_current: true }];
    const flushYears = () => http.expectOne(req => req.url.endsWith('/academic-years') && req.method === 'GET')
      .flush({ success: true, data: years, pagination: { page: 1, totalPages: 1 } });

    const first = TestBed.createComponent(DashboardLayout);
    first.detectChanges();
    flushYears();
    expect(first.componentInstance.selectedYear()?.id).toBe(2);
    (first.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('#navbar-year-button')!.click();
    first.detectChanges();
    (first.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.year-popover button')!.click();
    expect(first.componentInstance.selectedYear()?.id).toBe(1);
    first.destroy();

    const next = TestBed.createComponent(DashboardLayout);
    next.detectChanges();
    flushYears();
    expect(next.componentInstance.selectedYear()?.id).toBe(1);
    flushPermissions();
    http.verify();
  });

  it('debounces record search, handles keyboard selection and Escape, and reports request errors', async () => {
    vi.useFakeTimers();
    try {
      user.set({ id: 4, name: 'Admin User', role: 'admin' });
      const fixture = TestBed.createComponent(DashboardLayout);
      const http = TestBed.inject(HttpTestingController);
    const flushPermissions = () => http.match(req => req.url.endsWith('/permissions/me')).forEach(req => req.flush({ success: true, data: { role: 'admin', enforced: false, groups: {}, protectedGroups: [] } }));
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      fixture.detectChanges();
      http.expectOne(req => req.url.endsWith('/academic-years')).flush({ success: true, data: [], pagination: { page: 1, totalPages: 0 } });

      const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.global-search input')!;
      input.focus();
      const enterTerm = (term: string) => { input.value = term; input.dispatchEvent(new Event('input')); };
      enterTerm('an');
      await vi.advanceTimersByTimeAsync(100);
      enterTerm('anika');
      await vi.advanceTimersByTimeAsync(259);
      http.expectNone(req => req.url.endsWith('/search'));
      await vi.advanceTimersByTimeAsync(1);
      http.expectOne(req => req.url.endsWith('/search') && req.params.get('q') === 'anika' && req.withCredentials)
        .flush({ data: [{ module: 'students', records: [{ id: 6, name: 'Anika', code: 'STU6' }] }] });
      fixture.detectChanges();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
      fixture.detectChanges();
      expect(input.getAttribute('aria-activedescendant')).toBe('record-students-6');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(navigate).toHaveBeenCalledWith(['/admin', 'students'], { queryParams: { record: 6 } });

      input.click();
      enterTerm('next');
      await vi.advanceTimersByTimeAsync(260);
      http.expectOne(req => req.url.endsWith('/search')).flush({}, { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).querySelector('.search-popover')?.textContent).toContain('temporarily unavailable');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(fixture.componentInstance.globalSearchOpen()).toBe(false);
      flushPermissions();
      http.verify();
    } finally {
      vi.useRealTimers();
    }
  });

  it('loads the notification bell feed and keeps the authenticated profile', () => {
    const fixture = TestBed.createComponent(DashboardLayout);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    const html = fixture.nativeElement as HTMLElement;
    html.querySelector<HTMLButtonElement>('.notification')!.click();
    fixture.detectChanges();
    http.expectOne(req => req.url.endsWith('/notifications') && req.params.get('limit') === '6')
      .flush({ success: true, data: [
        { id: 'event:3', category: 'event', title: 'Fee reminder', message: 'Semester fee is due.', created_at: '2026-01-02T10:00:00Z', read_at: null, navigation_path: null },
        { id: 'notice:1', category: 'notice', title: 'Welcome', message: 'Welcome to EduERP.', created_at: '2026-01-01T09:00:00Z', read_at: '2026-01-01T09:30:00Z', navigation_path: null },
      ], total: 2, unread_count: 1 });
    fixture.detectChanges();
    expect(html.querySelector('.notification-badge')?.textContent).toContain('1');
    expect(html.querySelector('.notification-popover')?.textContent).toContain('Fee reminder');
    html.querySelector<HTMLButtonElement>('.notification-item')!.click();
    http.expectOne(req => req.url.endsWith('/notifications/event/3/read')).flush({ success: true });
    fixture.detectChanges();
    expect(fixture.componentInstance.navbarNotificationUnread()).toBe(0);
    html.querySelector<HTMLButtonElement>('.profile-button')!.click();
    fixture.detectChanges();
    expect(html.querySelector('.notification-popover')).toBeNull();
    expect(html.querySelector('.profile-menu')?.textContent).toContain('Test User');
    expect(html.querySelector('.profile-menu')?.textContent).toContain('Sign out');
  });

  it('shows the admin profile card with real account data and supported actions', () => {
    user.set({ id: 4, name: 'Admin User', role: 'admin' });
    const routerEvents = new Subject<RouterEvent>();
    vi.spyOn(TestBed.inject(Router), 'events', 'get').mockReturnValue(routerEvents);
    const fixture = TestBed.createComponent(DashboardLayout);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).expectOne(req => req.url.endsWith('/academic-years'))
      .flush({ success: true, data: [], pagination: { page: 1, totalPages: 0 } });
    const html = fixture.nativeElement as HTMLElement;
    const trigger = html.querySelector<HTMLButtonElement>('.profile-button')!;
    trigger.click();
    fixture.detectChanges();
    const menu = html.querySelector('.admin-profile-menu')!;
    expect(menu.querySelector('.avatar')?.textContent).toBe('AU');
    expect(menu.textContent).toContain('Admin User');
    expect(menu.textContent).toContain('Admin Portal');
    expect(menu.querySelector('.profile-watermark')?.textContent).toBe('admin_panel_settings');
    const audit = menu.querySelector<HTMLAnchorElement>('a[href="/admin/activity-history"]')!;
    expect(audit.textContent).toContain('View administrative activity history');
    expect(menu.querySelector('a[href="/admin/backup-recovery"]')?.textContent).toContain('Data & Backups');
    expect([...menu.querySelectorAll('button.admin-profile-action:disabled')].map(b => b.textContent)).toEqual([expect.stringContaining('My Profile'), expect.stringContaining('Account & Security'), expect.stringContaining('System Settings')]);
    const logout = vi.spyOn(fixture.componentInstance, 'logout').mockImplementation(() => {});
    menu.querySelector<HTMLButtonElement>('.admin-sign-out')!.click();
    expect(logout).toHaveBeenCalledOnce();

    audit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(menu.hasAttribute('inert')).toBe(true);
    expect(menu.classList.contains('is-open')).toBe(false);

    trigger.click();
    html.querySelector<HTMLElement>('.brand-name')!.click();
    expect(fixture.componentInstance.profileOpen()).toBe(false);
    trigger.click();
    document.body.click();
    expect(fixture.componentInstance.profileOpen()).toBe(false);

    trigger.click();
    routerEvents.next(new NavigationCancel(1, '/admin/activity-history', 'Cancelled'));
    expect(fixture.componentInstance.profileOpen()).toBe(true);
    routerEvents.next(new NavigationEnd(2, '/admin/activity-history', '/admin/activity-history'));
    expect(fixture.componentInstance.profileOpen()).toBe(false);
  });

  it('requests fullscreen and follows browser fullscreen changes', async () => {
    const fixture = TestBed.createComponent(DashboardLayout);
    const element = document.documentElement;
    const oldRequest = Object.getOwnPropertyDescriptor(element, 'requestFullscreen');
    const oldExit = Object.getOwnPropertyDescriptor(document, 'exitFullscreen');
    const oldFullscreen = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
    const request = vi.fn().mockResolvedValue(undefined);
    const exit = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(element, 'requestFullscreen', { configurable: true, value: request });
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
    let active: Element | null = null;
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => active });
    fixture.detectChanges();
    try {
      await fixture.componentInstance.toggleFullscreen();
      expect(request).toHaveBeenCalledOnce();
      active = element;
      document.dispatchEvent(new Event('fullscreenchange'));
      expect(fixture.componentInstance.fullscreen()).toBe(true);
      await fixture.componentInstance.toggleFullscreen();
      expect(exit).toHaveBeenCalledOnce();
      active = null;
      document.dispatchEvent(new Event('fullscreenchange'));
      expect(fixture.componentInstance.fullscreen()).toBe(false);
      request.mockRejectedValueOnce(new Error('Denied'));
      await fixture.componentInstance.toggleFullscreen();
      expect(fixture.componentInstance.fullscreenError()).toContain('could not be changed');
    } finally {
      if (oldRequest) Object.defineProperty(element, 'requestFullscreen', oldRequest);
      else Reflect.deleteProperty(element, 'requestFullscreen');
      if (oldExit) Object.defineProperty(document, 'exitFullscreen', oldExit);
      else Reflect.deleteProperty(document, 'exitFullscreen');
      if (oldFullscreen) Object.defineProperty(document, 'fullscreenElement', oldFullscreen);
      else Reflect.deleteProperty(document, 'fullscreenElement');
    }
  });
});
