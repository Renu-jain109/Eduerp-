import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { Notifications } from './notifications';

const feed = () => ({
  success: true,
  data: [
    { id: 'event:11', category: 'event', title: 'Fee reminder', message: 'Semester fee is due.', created_at: '2026-01-02T10:00:00Z', read_at: null, navigation_path: '/student/my-fees' },
    { id: 'notice:5', category: 'notice', title: 'Exam schedule', message: 'Timetable published.', created_at: '2026-01-01T09:00:00Z', read_at: '2026-01-01T12:00:00Z', navigation_path: null },
  ],
  total: 2, unread_count: 1,
});

describe('Notifications', () => {
  let fixture: ComponentFixture<Notifications>;
  let component: Notifications;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Notifications],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    HTMLDialogElement.prototype.close = function close() { this.open = false; };
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Notifications);
    component = fixture.componentInstance;
  });

  // Verify first, then always reset the module so one failing test cannot leave an instantiated TestBed for the next one.
  afterEach(() => {
    try { http.verify(); } finally { TestBed.resetTestingModule(); }
  });

  const prefs = (over: Partial<Record<string, boolean>> = {}) => ({
    success: true,
    data: { email_notifications: true, in_app_notifications: true, notice_alerts: true, academic_alerts: true, persisted: true, ...over },
  });

  /** The page requests the feed and the saved preferences when it is created; both must be answered. */
  function flushPrefs(body: object = prefs()) {
    const req = http.expectOne(r => r.method === 'GET' && r.url.endsWith('/notifications/preferences'));
    expect(req.request.withCredentials).toBe(true);
    req.flush(body);
  }

  function flushFeed(body = feed()) {
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/notifications')).flush(body);
    flushPrefs();
  }

  it('loads notifications and computes read counts from the live API', async () => {
    fixture.autoDetectChanges();
    flushFeed();
    await fixture.whenStable();
    expect(component.items().length).toBe(2);
    expect(component.unread()).toBe(1);
    expect(component.readCount()).toBe(1);
  });

  it('sends category and unread filters to the API', async () => {
    fixture.autoDetectChanges();
    flushFeed();
    await fixture.whenStable();
    component.category.set('notice');
    component.onlyUnread.set(true);
    component.apply();
    const request = http.expectOne(r => r.url.endsWith('/notifications'));
    expect(request.request.params.get('category')).toBe('notice');
    expect(request.request.params.get('unread')).toBe('true');
    request.flush({ ...feed(), data: [], total: 0, unread_count: 0 });
  });

  it('marks a single notification as read without duplicate submissions', async () => {
    fixture.autoDetectChanges();
    flushFeed();
    await fixture.whenStable();
    const unreadItem = component.items()[0];
    expect(unreadItem.read_at).toBeNull();
    const pending = component.mark(unreadItem);
    const read = http.expectOne(r => r.url.endsWith('/notifications/event/11/read'));
    read.flush({ success: true });
    await pending;
    expect(component.unread()).toBe(0);
    // Already-read notifications should not trigger another request.
    unreadItem.read_at = unreadItem.read_at ?? 'now';
    await component.mark(unreadItem);
    http.expectNone(r => r.url.includes('/read'));
  });

  it('opens the details dialog and shows the selected notification', async () => {
    fixture.autoDetectChanges();
    flushFeed();
    await fixture.whenStable();
    // Opening an unread notification marks it as read first.
    const pending = component.open(component.items()[0]);
    http.expectOne(r => r.url.endsWith('/notifications/event/11/read')).flush({ success: true });
    await pending;
    expect(component.selected()?.title).toBe('Fee reminder');
  });

  it('clears filters and reloads', async () => {
    fixture.autoDetectChanges();
    flushFeed();
    await fixture.whenStable();
    component.category.set('notice');
    component.onlyUnread.set(true);
    component.clearFilters();
    const request = http.expectOne(r => r.url.endsWith('/notifications'));
    expect(request.request.params.get('category')).toBeNull();
    expect(request.request.params.get('unread')).toBeNull();
    request.flush(feed());
  });

  it('shows the saved notification preferences from the API', async () => {
    fixture.autoDetectChanges();
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/notifications')).flush(feed());
    flushPrefs(prefs({ email_notifications: false, academic_alerts: false }));
    await fixture.whenStable();
    expect(component.preferences()).toMatchObject({ email_notifications: false, in_app_notifications: true, notice_alerts: true, academic_alerts: false });
  });

  it('keeps the default preferences when the preferences API is unavailable', async () => {
    fixture.autoDetectChanges();
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/notifications')).flush(feed());
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/notifications/preferences')).flush({ message: 'down' }, { status: 503, statusText: 'Unavailable' });
    await fixture.whenStable();
    expect(component.preferences()).toEqual({ email_notifications: true, in_app_notifications: true, notice_alerts: true, academic_alerts: true });
    expect(component.items().length).toBe(2);
  });

  it('saves changed preferences and reports a failed save', async () => {
    fixture.autoDetectChanges();
    flushFeed();
    await fixture.whenStable();
    component.togglePreference('notice_alerts');
    component.savePreferences();
    const put = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/notifications/preferences'));
    expect(put.request.body).toEqual({ email_notifications: true, in_app_notifications: true, notice_alerts: false, academic_alerts: true });
    expect(put.request.withCredentials).toBe(true);
    put.flush(prefs({ notice_alerts: false }));
    expect(component.prefsSaving()).toBe(false);
    expect(component.preferences().notice_alerts).toBe(false);

    component.savePreferences();
    http.expectOne(r => r.method === 'PUT').flush({ message: 'Unable to save preferences.' }, { status: 500, statusText: 'Server Error' });
    expect(component.prefsError()).toBe('Unable to save preferences.');
  });

  it('exposes only whitelisted navigation paths', async () => {
    fixture.autoDetectChanges();
    flushFeed();
    await fixture.whenStable();
    expect(component.safePath('/student/my-fees')).toBe('/student/my-fees');
    expect(component.safePath('javascript:alert(1)')).toBeNull();
    expect(component.safePath('/unknown/path/deeper/levels')).toBeNull();
  });
});
