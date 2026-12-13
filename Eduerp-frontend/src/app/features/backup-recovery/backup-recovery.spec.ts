import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { BackupRecovery } from './backup-recovery';

const page = { page: 1, limit: 10, total: 0, totalPages: 1 };
const backup = {
  id: 7, code: 'BKP-1007', name: 'eduerp-20261212-120000-7.sql.gz', status: 'completed', stale: false, type: 'manual', created_by: 'Renu Jain',
  started_at: '2026-12-12 10:00:00', finished_at: '2026-12-12 10:00:09', duration_seconds: 9, size_bytes: 2048, error_message: null, file_available: true,
};
const failed = { ...backup, id: 8, code: 'BKP-1008', status: 'failed', name: 'Backup #8', file_available: false, size_bytes: null, error_message: 'mysqldump was not found' };
const summary = { total: 5, successful: 3, failed: 1, running: 1, last_successful_at: '2026-12-12 10:00:09' };

describe('BackupRecovery', () => {
  let http: HttpTestingController;

  function create(rows: unknown[] = [backup, failed]) {
    TestBed.configureTestingModule({ imports: [BackupRecovery], providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(BackupRecovery);
    fixture.detectChanges();
    return { fixture, rows };
  }
  function flushInitial(rows: unknown[]) {
    http.expectOne(r => r.url.endsWith('/backup-recovery/summary')).flush({ success: true, data: summary });
    http.expectOne(r => r.url.endsWith('/backup-recovery') && r.method === 'GET').flush({ success: true, data: rows, pagination: { ...page, total: rows.length } });
  }

  afterEach(() => http.verify());

  it('shows a loading state, then the summary cards and the history from the API', () => {
    const { fixture } = create();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Loading backups');
    flushInitial([backup, failed]);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('.stats article').length).toBe(4);
    expect(el.textContent).toContain('Total Backups');
    expect(el.textContent).toContain('BKP-1007');
    expect(el.textContent).toContain('Successful');
    expect(el.textContent).toContain('Failed');
    expect(el.querySelector('[aria-label="Retry failed backup"]')).not.toBeNull();
  });

  it('follows the server confirmation before shortening retention, then resends with the one-time token', () => {
    const { fixture } = create();
    flushInitial([backup]);
    const c = fixture.componentInstance;
    c.settingsForm.patchValue({ auto_backup: true, frequency: 'daily', retention_days: 30 });
    c.submitSettings();
    const first = http.expectOne(r => r.url.endsWith('/backup-recovery/settings') && r.method === 'PUT');
    expect(first.request.body.retention_confirmation).toBeUndefined();
    const token = 'a'.repeat(64);
    first.flush({ success: false, code: 'retention_confirmation_required', confirmation_token: token, from: 90, to: 30, affected_files: 2 }, { status: 409, statusText: 'Conflict' });
    expect(c.retentionChange()).toEqual({ from: 90, to: 30, files: 2, token });
    http.expectNone(r => r.method === 'PUT');
    c.confirmRetention();
    const second = http.expectOne(r => r.url.endsWith('/backup-recovery/settings') && r.method === 'PUT');
    expect(second.request.body.retention_confirmation).toBe(token);
    second.flush({ success: true, data: { auto_backup: true, frequency: 'daily', retention_days: 30 } });
    expect(c.retentionChange()).toBeNull();
    http.match(r => r.method === 'GET');
  });

  it('puts the retention back when the confirmation is cancelled', () => {
    const { fixture } = create();
    flushInitial([backup]);
    const c = fixture.componentInstance;
    c.schedule.set({ retention_days: 90 } as never);
    c.settingsForm.patchValue({ retention_days: 30 });
    c.retentionChange.set({ from: 90, to: 30, files: 1, token: 'a'.repeat(64) });
    c.cancelRetention();
    expect(c.retentionChange()).toBeNull();
    expect(c.settingsForm.controls.retention_days.value).toBe(90);
    http.expectNone(r => r.method === 'PUT');
  });

  it('shows an empty state when there are no backups', () => {
    const { fixture } = create();
    flushInitial([]);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No backups yet');
  });

  it('shows an error state with a retry when the server cannot be reached', () => {
    const { fixture } = create();
    http.expectOne(r => r.url.endsWith('/backup-recovery/summary')).flush({}, { status: 500, statusText: 'x' });
    http.expectOne(r => r.url.endsWith('/backup-recovery') && r.method === 'GET').error(new ProgressEvent('error'), { status: 0 });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.br-alert')?.textContent).toContain('Cannot reach the server');
    expect(el.textContent).toContain('Retry');
  });

  it('sends the applied filters to the API', () => {
    const { fixture } = create();
    flushInitial([backup]);
    const c = fixture.componentInstance;
    c.setDraft('status', 'failed');
    c.setDraft('search', ' BKP-1008 ');
    c.applyFilters();
    const req = http.expectOne(r => r.url.endsWith('/backup-recovery') && r.method === 'GET');
    expect(req.request.params.get('status')).toBe('failed');
    expect(req.request.params.get('search')).toBe('BKP-1008');
    req.flush({ success: true, data: [], pagination: page });
  });

  it('creates a backup and refreshes the totals, and reports a failed creation as an error', () => {
    const { fixture } = create();
    flushInitial([backup]);
    const c = fixture.componentInstance;
    c.createBackup();
    expect(c.creating()).toBe(true);
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/backup-recovery')).flush({ success: false, message: 'mysqldump was not found on the server.' }, { status: 500, statusText: 'x' });
    expect(c.creating()).toBe(false);
    expect(c.error()).toContain('mysqldump was not found');
    http.expectOne(r => r.url.endsWith('/backup-recovery/summary')).flush({ success: true, data: summary });
    http.expectOne(r => r.url.endsWith('/backup-recovery') && r.method === 'GET').flush({ success: true, data: [backup], pagination: { ...page, total: 1 } });
  });

  it('loads the schedule and saves a settings change through the existing settings API', () => {
    const { fixture } = create();
    flushInitial([backup]);
    const c = fixture.componentInstance;
    c.setTab('schedule');
    http.expectOne(r => r.url.endsWith('/backup-recovery/schedule')).flush({ success: true, data: {
      auto_backup: false, frequency: 'daily', retention_days: 90, state: 'disabled', last_run_at: null, last_success_at: null, next_run_at: null, check_interval_minutes: 15, compression: 'gzip', storage: 'Server local storage' } });
    http.expectOne(r => r.url.endsWith('/system-settings') && r.method === 'GET').flush({ success: true, data: {
      settings: { backup: { auto_backup: false, frequency: 'daily', retention_days: 90 } }, options: { backup_retention: [30, 90] } } });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Automatic backups off');
    c.toggleAuto();
    const save = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/backup-recovery/settings'));
    expect(save.request.body).toEqual({ auto_backup: true, frequency: 'daily', retention_days: 90 });
    save.flush({ success: true, data: { auto_backup: true, frequency: 'daily', retention_days: 90 } });
    http.expectOne(r => r.url.endsWith('/backup-recovery/schedule')).flush({ success: true, data: {
      auto_backup: true, frequency: 'daily', retention_days: 90, state: 'due', last_run_at: null, last_success_at: null, next_run_at: null, check_interval_minutes: 15, compression: 'gzip', storage: 'Server local storage' } });
  });

  it('only allows the isolated restore test after readiness passes and the warning is acknowledged', () => {
    const { fixture } = create();
    flushInitial([backup]);
    const c = fixture.componentInstance;
    c.setTab('restore');
    http.expectOne(r => r.url.endsWith('/backup-recovery/readiness')).flush({ success: true, data: { ready: false, live_restore: 'unavailable', checks: [{ key: 'restore_tool', label: 'Restore test tool (mysql) is available', ok: false, required: true }] } });
    http.expectOne(r => r.url.endsWith('/backup-recovery') && r.params.get('status') === 'completed').flush({ success: true, data: [backup], pagination: { ...page, total: 1 } });
    http.expectOne(r => r.url.endsWith('/backup-recovery/activity')).flush({ success: true, data: [], pagination: page });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Live restore is not available here');
    expect(el.textContent).toContain('Not ready');
    c.acknowledged.set(true);
    expect(c.canRestoreTest()).toBe(false);
    c.runRestoreTest();
    http.expectNone(r => r.url.endsWith('/restore-check'));
    c.readiness.set({ ready: true, live_restore: 'unavailable', checks: [] });
    expect(c.canRestoreTest()).toBe(true);
    c.acknowledged.set(false);
    expect(c.canRestoreTest()).toBe(false);
  });

  it('runs the isolated test with confirmation and shows a failed result as failed', () => {
    const { fixture } = create();
    flushInitial([backup]);
    const c = fixture.componentInstance;
    c.setTab('restore');
    http.expectOne(r => r.url.endsWith('/backup-recovery/readiness')).flush({ success: true, data: { ready: true, live_restore: 'unavailable', checks: [] } });
    http.expectOne(r => r.url.endsWith('/backup-recovery') && r.params.get('status') === 'completed').flush({ success: true, data: [backup], pagination: { ...page, total: 1 } });
    http.expectOne(r => r.url.endsWith('/backup-recovery/activity')).flush({ success: true, data: [], pagination: page });
    c.acknowledged.set(true);
    c.runRestoreTest();
    const req = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/7/restore-check'));
    expect(req.request.body).toEqual({ confirm: true });
    req.flush({ success: true, data: { id: 7, code: 'BKP-1007', status: 'failed', error: 'The backup failed its integrity check.', steps: [{ key: 'integrity', label: 'Backup file integrity', status: 'failed', detail: null }],
      tables: null, duration_seconds: 1, cleanup: 'not_needed', live_restore_performed: false } });
    http.expectOne(r => r.url.endsWith('/backup-recovery/activity')).flush({ success: true, data: [], pagination: page });
    http.expectOne(r => r.url.endsWith('/backup-recovery/readiness')).flush({ success: true, data: { ready: true, live_restore: 'unavailable', checks: [] } });
    fixture.detectChanges();
    const result = (fixture.nativeElement as HTMLElement).querySelector('.result');
    expect(result?.classList.contains('fail')).toBe(true);
    expect(result?.textContent).toContain('restore test failed');
    expect(result?.textContent).toContain('Live database changed: no');
  });

  it('formats sizes and durations', () => {
    const { fixture } = create();
    flushInitial([]);
    const c = fixture.componentInstance;
    expect(c.fmtSize(null)).toBe('-');
    expect(c.fmtSize(2048)).toBe('2.0 KB');
    expect(c.fmtSize(5 * 1048576)).toBe('5.0 MB');
    expect(c.fmtDuration(75)).toBe('1m 15s');
    expect(c.fmtDuration(null)).toBe('-');
  });
});
