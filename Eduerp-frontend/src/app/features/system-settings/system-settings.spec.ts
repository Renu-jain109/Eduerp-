import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SystemSettings } from './system-settings';
import { SystemSettingsData } from '../../core/models/system-settings.model';

function payload(): SystemSettingsData {
  return {
    settings: {
      institution: { name: 'Sample Institute', code: 'SI-01', type: 'college', established_year: 2010, time_zone: 'Asia/Kolkata', date_format: 'DD MMM, YYYY', language: 'en-IN', portals: { student: true, staff: true }, maintenance_mode: false },
      security: { session_timeout_minutes: 60, password_min_length: 12, password_require_uppercase: false, password_require_number: false, password_require_special: false },
      notifications: { channels: { email: false, sms: false, in_app: true }, channel_priority: ['in_app', 'email', 'sms'], rules: { notice_published: true } },
      academic: { default_academic_year_id: null, grading_scale_id: null, default_class_type: 'regular', attendance_calculation: 'working_days' },
      email: { provider: 'custom', host: '', port: 587, secure: false, username: '', from_name: '', from_email: '', has_password: false },
      integrations: { google_workspace: { enabled: false, domain: '' }, microsoft_365: { enabled: false, tenant_id: '' }, payment_gateway: { enabled: false, provider: 'razorpay', merchant_id: '' } },
      backup: { auto_backup: false, frequency: 'daily', retention_days: 90 },
    },
    configured: { institution: true, security: false, notifications: false, academic: false, email: false, integrations: false, backup: false },
    updated_at: { institution: null, security: null, notifications: null, academic: null, email: null, integrations: null, backup: null },
    logo: { has_logo: false, updated_at: null },
    summary: { health: { percent: 17, status: 'incomplete', checks: [{ key: 'institution', label: 'Institution profile', ok: true }] }, security_policies: 2, notification_rules: 1, backup: { status: 'none', last_backup_at: null, last_size_bytes: null, last_error: null } },
    options: { academic_years: [], grading_scales: [], session_minutes: [15, 30, 60], backup_retention: [30, 90], smtp_ports: [25, 465, 587, 2525] },
  };
}

describe('SystemSettings', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [SystemSettings], providers: [provideHttpClient(), provideHttpClientTesting()] }));

  it('loads settings from the API and tracks unsaved edits per card', () => {
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(SystemSettings);
    const component = fixture.componentInstance;
    http.expectOne(req => req.url.endsWith('/system-settings') && req.method === 'GET').flush({ success: true, data: payload() });
    http.expectOne(req => req.url.endsWith('/system-settings/backups')).flush({ success: true, data: [] });

    expect(component.draft.institution.name).toBe('Sample Institute');
    expect(component.isDirty('institution')).toBe(false);
    component.draft.institution.name = 'Changed';
    expect(component.isDirty('institution')).toBe(true);
    expect(component.isDirty('security')).toBe(false);

    component.discard('institution');
    expect(component.draft.institution.name).toBe('Sample Institute');
    http.verify();
  });

  it('sends only the edited group when saving', () => {
    const http = TestBed.inject(HttpTestingController);
    const component = TestBed.createComponent(SystemSettings).componentInstance;
    http.expectOne(req => req.method === 'GET' && req.url.endsWith('/system-settings')).flush({ success: true, data: payload() });
    http.expectOne(req => req.url.endsWith('/system-settings/backups')).flush({ success: true, data: [] });

    component.draft.security.session_timeout_minutes = 30;
    component.save('security');
    const request = http.expectOne(req => req.method === 'PUT' && req.url.endsWith('/system-settings/security'));
    expect(request.request.body.session_timeout_minutes).toBe(30);
    const updated = payload();
    updated.settings.security.session_timeout_minutes = 30;
    request.flush({ success: true, data: updated });
    expect(component.isDirty('security')).toBe(false);
    http.verify();
  });

  it('shows only the selected section and keeps edits when switching', async () => {
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(SystemSettings);
    const component = fixture.componentInstance;
    http.expectOne(req => req.method === 'GET' && req.url.endsWith('/system-settings')).flush({ success: true, data: payload() });
    http.expectOne(req => req.url.endsWith('/system-settings/backups')).flush({ success: true, data: [] });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('section.ss-card').length).toBe(1);
    expect(el.querySelector('#ss-institution')).not.toBeNull();

    const nameInput = el.querySelector<HTMLInputElement>('#ss-institution input[type="text"]')!;
    nameInput.value = 'Edited';
    nameInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('.ss-unsaved')?.textContent).toContain('Institution Profile');
    expect(el.querySelectorAll('.ss-nav .ss-dot').length).toBe(1);

    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('.ss-nav button'));
    expect(buttons.length).toBe(6);
    buttons[1].click();
    fixture.detectChanges();
    expect(el.querySelectorAll('section.ss-card').length).toBe(1);
    expect(el.querySelector('#ss-security')).not.toBeNull();
    expect(el.querySelector('#ss-institution')).toBeNull();
    expect(buttons[1].getAttribute('aria-current')).toBe('true');
    expect(el.textContent).toContain('Not available yet');
    expect(component.draft.institution.name).toBe('Edited');

    buttons[4].click();
    fixture.detectChanges();
    expect(el.querySelector('#ss-email')).not.toBeNull();
    expect(el.textContent).toContain('Integrations');
    buttons[5].click();
    fixture.detectChanges();
    expect(el.querySelector('#ss-backup')).not.toBeNull();
    http.verify();
  });

  it('always shows the body and footer of every selected section', () => {
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(SystemSettings);
    const component = fixture.componentInstance;
    http.expectOne(req => req.method === 'GET' && req.url.endsWith('/system-settings')).flush({ success: true, data: payload() });
    http.expectOne(req => req.url.endsWith('/system-settings/backups')).flush({ success: true, data: [] });
    // Old collapse state must never hide a body, even if it is somehow set.
    component.collapsed.set(new Set(['institution', 'security', 'notifications', 'academic', 'email', 'backup']));
    component.toggleCollapse('security');
    const el: HTMLElement = fixture.nativeElement;
    for (const item of component.navItems) {
      component.goTo(item.id);
      fixture.detectChanges();
      expect(component.isCollapsed(item.id)).toBe(false);
      expect(el.querySelectorAll('section.ss-card').length).toBe(1);
      expect(el.querySelector('#ss-' + item.id + ' .ss-card-body')).not.toBeNull();
      expect(el.querySelector('#ss-' + item.id + ' .ss-chevron')).toBeNull();
    }
    http.verify();
  });

  it('warns before leaving the page with unsaved changes', () => {
    const http = TestBed.inject(HttpTestingController);
    const component = TestBed.createComponent(SystemSettings).componentInstance;
    http.expectOne(req => req.method === 'GET' && req.url.endsWith('/system-settings')).flush({ success: true, data: payload() });
    http.expectOne(req => req.url.endsWith('/system-settings/backups')).flush({ success: true, data: [] });
    const clean = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    component.warnUnsaved(clean);
    expect(clean.defaultPrevented).toBe(false);
    component.draft.academic.default_class_type = 'online' as never;
    const dirty = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    component.warnUnsaved(dirty);
    expect(dirty.defaultPrevented).toBe(true);
    expect(component.dirtyLabels()).toEqual(['Academic Defaults']);
    http.verify();
  });

  it('shows a retry state when the API is unavailable', () => {
    const http = TestBed.inject(HttpTestingController);
    const component = TestBed.createComponent(SystemSettings).componentInstance;
    http.expectOne(req => req.method === 'GET').flush({ success: false, message: 'System settings setup is pending.' }, { status: 503, statusText: 'Unavailable' });
    expect(component.loadError()).toContain('setup is pending');
    http.verify();
  });
});
