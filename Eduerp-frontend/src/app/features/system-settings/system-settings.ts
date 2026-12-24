import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, HostListener, OnDestroy, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AcademicSettings, BackupRun, BackupSettings, EmailSettings, InstitutionSettings, IntegrationSettings,
  NotificationChannel, NotificationSettings, SecuritySettings, SettingsGroup, SystemSettingsData,
} from '../../core/models/system-settings.model';
import { SystemSettingsService } from '../../core/services/system-settings.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

type EmailDraft = EmailSettings & { password: string; clear_password: boolean };

interface Drafts {
  institution: InstitutionSettings;
  security: SecuritySettings;
  notifications: NotificationSettings;
  academic: AcademicSettings;
  email: EmailDraft;
  integrations: IntegrationSettings;
  backup: BackupSettings;
}

const GROUPS: SettingsGroup[] = ['institution', 'security', 'notifications', 'academic', 'email', 'integrations', 'backup'];
const SMTP_PRESETS: Record<string, { host: string; port: number } | undefined> = {
  gmail: { host: 'smtp.gmail.com', port: 587 },
  outlook: { host: 'smtp.office365.com', port: 587 },
};
const CHANNEL_LABEL: Record<NotificationChannel, string> = { email: 'Email', in_app: 'In-App', sms: 'SMS' };
const ORDERS: NotificationChannel[][] = [
  ['in_app', 'email', 'sms'], ['in_app', 'sms', 'email'], ['email', 'in_app', 'sms'],
  ['email', 'sms', 'in_app'], ['sms', 'in_app', 'email'], ['sms', 'email', 'in_app'],
];
const RULE_LABELS: Record<string, string> = {
  notice_published: 'Notice published', result_published: 'Results published', admit_card_issued: 'Admit card issued',
  attendance_alert: 'Attendance alerts', calendar_event: 'Calendar events', account_activity: 'Account activity',
  assignment_posted: 'Assignments posted', fee_reminder: 'Fee reminders',
};

@Component({
  selector: 'app-system-settings',
  imports: [FormsModule, SuccessToastComponent],
  styleUrl: './system-settings.css',
  templateUrl: './system-settings.html',
})
export class SystemSettings implements OnDestroy {
  private readonly api = inject(SystemSettingsService);
  private readonly toast = inject(SuccessToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly groups = GROUPS;
  readonly channelLabel = CHANNEL_LABEL;
  readonly ruleKeys = Object.keys(RULE_LABELS);
  readonly ruleLabels = RULE_LABELS;
  readonly orders = ORDERS.map(order => ({ key: order.join('>'), label: order.map(item => CHANNEL_LABEL[item]).join(' → ') }));
  readonly timeZones = this.buildTimeZones();
  readonly dateFormats = ['DD MMM, YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'];
  readonly languages = [
    { value: 'en-IN', label: 'English (India)' }, { value: 'en-GB', label: 'English (UK)' },
    { value: 'en-US', label: 'English (US)' }, { value: 'hi-IN', label: 'Hindi (India)' },
  ];
  readonly navItems: { id: SettingsGroup; label: string; icon: string }[] = [
    { id: 'institution', label: 'Institution Profile', icon: 'account_balance' },
    { id: 'security', label: 'Access & Security', icon: 'shield' },
    { id: 'notifications', label: 'Notification Preferences', icon: 'notifications' },
    { id: 'academic', label: 'Academic Defaults', icon: 'school' },
    { id: 'email', label: 'Email & Integrations', icon: 'mail' },
    { id: 'backup', label: 'Backup & Maintenance', icon: 'database' },
  ];

  readonly data = signal<SystemSettingsData | null>(null);
  readonly loading = signal(true);
  readonly loadError = signal('');
  readonly saving = signal<SettingsGroup | null>(null);
  readonly errors = signal<Partial<Record<SettingsGroup, string>>>({});
  readonly collapsed = signal<ReadonlySet<string>>(new Set());
  readonly active = signal<SettingsGroup>('institution');
  readonly logoUrl = signal<string | null>(null);
  readonly logoBusy = signal(false);
  readonly logoError = signal('');
  readonly testing = signal(false);
  readonly testResult = signal<{ ok: boolean; message: string } | null>(null);
  readonly backingUp = signal(false);
  readonly backupError = signal('');
  readonly backupRuns = signal<BackupRun[]>([]);

  draft!: Drafts;
  private original: Record<SettingsGroup, string> = {} as Record<SettingsGroup, string>;

  constructor() { this.load(); }

  ngOnDestroy(): void { this.revokeLogo(); }

  /* ---------- loading ---------- */
  load(): void {
    this.loading.set(true);
    this.loadError.set('');
    this.api.load().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => {
        this.applyAll(response.data);
        this.loading.set(false);
        this.loadBackups();
      },
      error: (error: HttpErrorResponse) => {
        this.loading.set(false);
        this.loadError.set(this.message(error, 'System settings could not be loaded.'));
      },
    });
  }

  private applyAll(data: SystemSettingsData): void {
    this.draft = {
      institution: structuredClone(data.settings.institution),
      security: structuredClone(data.settings.security),
      notifications: structuredClone(data.settings.notifications),
      academic: structuredClone(data.settings.academic),
      email: { ...structuredClone(data.settings.email), password: '', clear_password: false },
      integrations: structuredClone(data.settings.integrations),
      backup: structuredClone(data.settings.backup),
    };
    this.snapshotOriginals(data);
    this.data.set(data);
    if (data.logo.has_logo) this.loadLogo(); else this.setLogo(null);
  }

  /** Keep other cards' unsaved edits; only the saved card resets to what the server stored. */
  private applySaved(data: SystemSettingsData, group: SettingsGroup | 'all'): void {
    if (group === 'all') { this.applyAll(data); return; }
    const fresh = group === 'email'
      ? { ...structuredClone(data.settings.email), password: '', clear_password: false }
      : structuredClone(data.settings[group]);
    (this.draft as unknown as Record<string, unknown>)[group] = fresh;
    this.snapshotOriginals(data);
    this.data.set(data);
  }

  private snapshotOriginals(data: SystemSettingsData): void {
    for (const group of GROUPS) this.original[group] = JSON.stringify(data.settings[group]);
  }

  /* ---------- dirty / discard / save ---------- */
  isDirty(group: SettingsGroup): boolean {
    if (!this.draft) return false;
    if (group === 'email') {
      const { password, clear_password, ...rest } = this.draft.email;
      return password !== '' || clear_password || JSON.stringify(rest) !== this.original.email;
    }
    return JSON.stringify(this.draft[group]) !== this.original[group];
  }

  discard(group: SettingsGroup): void {
    const data = this.data();
    if (!data) return;
    this.applySaved(data, group);
    this.setError(group, '');
  }

  save(group: SettingsGroup): void {
    if (this.saving() || !this.isDirty(group)) return;
    this.saving.set(group);
    this.setError(group, '');
    this.api.save(group, this.draft[group]).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => {
        this.saving.set(null);
        this.applySaved(response.data, group);
        this.toast.success(`${this.groupLabel(group)} saved.`);
      },
      error: (error: HttpErrorResponse) => {
        this.saving.set(null);
        this.setError(group, this.message(error, 'The settings could not be saved.'));
      },
    });
  }

  private setError(group: SettingsGroup, message: string): void {
    this.errors.update(current => ({ ...current, [group]: message }));
  }

  groupLabel(group: SettingsGroup): string {
    return { institution: 'Institution profile', security: 'Access and security', notifications: 'Notification preferences',
      academic: 'Academic defaults', email: 'Email settings', integrations: 'Integrations', backup: 'Backup settings' }[group];
  }

  /* ---------- layout helpers ---------- */
  /** One section is shown at a time, so no card is ever collapsed. */
  isCollapsed(_id: string): boolean { return false; }
  toggleCollapse(_id: string): void { /* sections are no longer collapsible */ }
  goTo(id: SettingsGroup): void {
    this.active.set(id);
    setTimeout(() => document.getElementById('ss-' + id + '-title')?.focus({ preventScroll: true }));
  }

  /** Email & Integrations share one nav entry. */
  navDirty(id: SettingsGroup): boolean {
    return id === 'email' ? this.isDirty('email') || this.isDirty('integrations') : this.isDirty(id);
  }
  dirtyLabels(): string[] {
    return this.navItems.filter(item => this.navDirty(item.id)).map(item => item.label);
  }
  @HostListener('window:beforeunload', ['$event'])
  warnUnsaved(event: BeforeUnloadEvent): void {
    if (this.dirtyLabels().length) { event.preventDefault(); event.returnValue = ''; }
  }

  /* ---------- institution ---------- */
  private buildTimeZones(): { value: string; label: string }[] {
    let zones: string[] = [];
    try { zones = Intl.supportedValuesOf('timeZone'); } catch { zones = ['UTC']; }
    zones = zones.map(zone => (zone === 'Asia/Calcutta' ? 'Asia/Kolkata' : zone));
    if (!zones.includes('UTC')) zones.push('UTC');
    const now = new Date();
    return zones.map(zone => {
      let offset = 'GMT';
      let minutes = 0;
      try {
        offset = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(now)
          .find(part => part.type === 'timeZoneName')?.value ?? 'GMT';
        const match = /GMT([+-])(\d{2}):(\d{2})/.exec(offset);
        if (match) minutes = (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
      } catch { /* keep default */ }
      return { value: zone, label: `(${offset === 'GMT' ? 'GMT+00:00' : offset}) ${zone.replaceAll('_', ' ')}`, minutes };
    }).sort((a, b) => a.minutes - b.minutes || a.value.localeCompare(b.value)).map(({ value, label }) => ({ value, label }));
  }

  zoneOptions(): { value: string; label: string }[] {
    const current = this.draft?.institution.time_zone;
    return current && !this.timeZones.some(zone => zone.value === current)
      ? [{ value: current, label: current }, ...this.timeZones] : this.timeZones;
  }

  initials(name: string): string {
    return (name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]?.toUpperCase() ?? '').join('') || 'IN';
  }

  /* ---------- logo ---------- */
  private loadLogo(): void {
    this.api.logo().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: blob => this.setLogo(URL.createObjectURL(blob)),
      error: () => this.setLogo(null),
    });
  }
  private setLogo(url: string | null): void { this.revokeLogo(); this.logoUrl.set(url); }
  private revokeLogo(): void { const current = this.logoUrl(); if (current) URL.revokeObjectURL(current); }

  chooseLogo(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.logoError.set('');
    if (!['image/png', 'image/jpeg'].includes(file.type)) { this.logoError.set('Choose a PNG or JPG image.'); return; }
    if (file.size > 512 * 1024) { this.logoError.set('The logo must be 512 KB or smaller.'); return; }
    this.logoBusy.set(true);
    this.api.uploadLogo(file).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.logoBusy.set(false); this.data.set(response.data); this.loadLogo(); this.toast.success('Institution logo updated.'); },
      error: (error: HttpErrorResponse) => { this.logoBusy.set(false); this.logoError.set(this.message(error, 'The logo could not be uploaded.')); },
    });
  }

  removeLogo(): void {
    if (this.logoBusy()) return;
    this.logoBusy.set(true);
    this.logoError.set('');
    this.api.removeLogo().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.logoBusy.set(false); this.data.set(response.data); this.setLogo(null); this.toast.success('Institution logo removed.'); },
      error: (error: HttpErrorResponse) => { this.logoBusy.set(false); this.logoError.set(this.message(error, 'The logo could not be removed.')); },
    });
  }

  /* ---------- security / notifications ---------- */
  sessionLabel(minutes: number): string {
    return minutes < 60 ? `${minutes} minutes` : minutes === 60 ? '1 hour' : `${minutes / 60} hours`;
  }
  passwordLengths = Array.from({ length: 21 }, (_, index) => index + 12);

  get priorityKey(): string { return this.draft.notifications.channel_priority.join('>'); }
  setPriority(key: string): void { this.draft.notifications.channel_priority = key.split('>') as NotificationChannel[]; }

  /* ---------- email ---------- */
  setProvider(provider: EmailSettings['provider']): void {
    this.draft.email.provider = provider;
    const preset = SMTP_PRESETS[provider];
    if (preset) { this.draft.email.host = preset.host; this.draft.email.port = preset.port; this.draft.email.secure = false; }
  }

  testEmail(): void {
    if (this.testing()) return;
    if (this.isDirty('email')) { this.testResult.set({ ok: false, message: 'Save the email settings first, then test the connection.' }); return; }
    this.testing.set(true);
    this.testResult.set(null);
    this.api.testEmail().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.testing.set(false); this.testResult.set({ ok: true, message: `${response.message} ${response.data.greeting}`.trim() }); },
      error: (error: HttpErrorResponse) => { this.testing.set(false); this.testResult.set({ ok: false, message: this.message(error, 'The connection test failed.') }); },
    });
  }

  integrationStatus(enabled: boolean): string { return enabled ? 'Enabled' : 'Not enabled'; }

  /* ---------- backups ---------- */
  loadBackups(): void {
    this.api.backups().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => this.backupRuns.set(response.data),
      error: () => this.backupRuns.set([]),
    });
  }

  runBackup(): void {
    if (this.backingUp()) return;
    this.backingUp.set(true);
    this.backupError.set('');
    this.api.runBackup().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => {
        this.backingUp.set(false);
        const data = response.data.settings;
        this.data.set(data);
        this.snapshotOriginals(data);
        this.loadBackups();
        this.toast.success('Database backup completed.');
      },
      error: (error: HttpErrorResponse) => {
        this.backingUp.set(false);
        this.backupError.set(this.message(error, 'The backup could not be completed.'));
        this.loadBackups();
        this.api.load().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: r => this.data.set(r.data) });
      },
    });
  }

  backupLabel(state: string): string {
    return { up_to_date: 'Up to Date', overdue: 'Overdue', none: 'No backup yet', running: 'Running', failed: 'Last backup failed' }[state] ?? state;
  }

  size(bytes: number | null): string {
    if (bytes === null || bytes === undefined) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  }

  healthLabel(status: string): string {
    return { healthy: 'Healthy', attention: 'Needs attention', incomplete: 'Incomplete' }[status] ?? status;
  }

  missingChecks(): string {
    const missing = this.data()?.summary.health.checks.filter(check => !check.ok).map(check => check.label) ?? [];
    return missing.length ? `Needs attention: ${missing.join(', ')}` : 'All configuration checks pass.';
  }

  /** Formats a server timestamp in the institution's own time zone and date format. */
  formatDateTime(value: string | null | undefined): string {
    if (!value) return '—';
    const date = new Date(value);
    if (isNaN(date.getTime())) return '—';
    const institution = this.data()?.settings.institution;
    const zone = institution?.time_zone || 'UTC';
    let parts: Intl.DateTimeFormatPart[];
    try {
      parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: true }).formatToParts(date);
    } catch {
      parts = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: true }).formatToParts(date);
    }
    const pick = (type: string) => parts.find(part => part.type === type)?.value ?? '';
    const monthShort = pick('month');
    const monthIndex = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(monthShort) + 1;
    const mm = String(monthIndex).padStart(2, '0');
    const day = pick('day');
    const year = pick('year');
    const format = institution?.date_format ?? 'DD MMM, YYYY';
    const datePart = format === 'DD/MM/YYYY' ? `${day}/${mm}/${year}` : format === 'MM/DD/YYYY' ? `${mm}/${day}/${year}`
      : format === 'YYYY-MM-DD' ? `${year}-${mm}-${day}` : `${day} ${monthShort}, ${year}`;
    return `${datePart}, ${pick('hour')}:${pick('minute')} ${pick('dayPeriod')}`;
  }

  private message(error: HttpErrorResponse, fallback: string): string {
    const detail = Array.isArray(error.error?.errors) ? error.error.errors.map((entry: { msg?: string }) => entry.msg).filter(Boolean)[0] : '';
    return typeof error.error?.message === 'string' && error.error.message !== 'Validation failed.' ? error.error.message : detail || fallback;
  }
}
