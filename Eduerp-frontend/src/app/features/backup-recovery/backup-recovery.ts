import { Component, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { BackupRecoveryService } from '../../core/services/backup-recovery.service';
import { SystemSettingsService } from '../../core/services/system-settings.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';
import {
  BackupActivity, BackupItem, BackupSchedule, BackupStatus, BackupSummary, IntegrityResult, Pagination, Readiness, RestoreResult, ScheduleState,
} from '../../core/models/backup-recovery.model';

export type Tab = 'history' | 'schedule' | 'restore' | 'settings' | 'activity';
const EMPTY_PAGE: Pagination = { page: 1, limit: 10, total: 0, totalPages: 1 };
const STATUS_LABEL: Record<BackupStatus, string> = { completed: 'Successful', failed: 'Failed', running: 'Running' };
const STATE_LABEL: Record<ScheduleState, string> = { disabled: 'Automatic backups off', scheduled: 'Scheduled', due: 'Due now', running: 'Backup running' };
const FREQ_LABEL: Record<string, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };

@Component({
  selector: 'app-backup-recovery',
  imports: [ReactiveFormsModule, SuccessToastComponent],
  styleUrl: './backup-recovery.css',
  templateUrl: './backup-recovery.html',
})
export class BackupRecovery {
  private readonly service = inject(BackupRecoveryService);
  private readonly settingsApi = inject(SystemSettingsService);
  private readonly fb = inject(FormBuilder);
  private readonly toast = inject(SuccessToastService);
  @ViewChild('detailDialog') private detailDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('retentionDialog') private retentionDialog?: ElementRef<HTMLDialogElement>;
  readonly retentionChange = signal<{ from: number; to: number; files: number; token: string } | null>(null);

  readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'history', label: 'Backup History', icon: 'history' },
    { id: 'schedule', label: 'Scheduled Backups', icon: 'event_repeat' },
    { id: 'restore', label: 'Restore & Recovery', icon: 'settings_backup_restore' },
    { id: 'settings', label: 'Backup Settings', icon: 'tune' },
    { id: 'activity', label: 'Activity Logs', icon: 'fact_check' },
  ];
  readonly statusOptions: BackupStatus[] = ['completed', 'failed', 'running'];
  readonly frequencies = ['daily', 'weekly', 'monthly'] as const;

  readonly tab = signal<Tab>('history');
  readonly summary = signal<BackupSummary | null>(null);
  readonly error = signal('');
  readonly loading = signal(true);
  readonly tabLoading = signal(false);
  readonly creating = signal(false);
  readonly saving = signal(false);

  // history
  readonly draft = signal({ search: '', status: '', type: '', date_from: '', date_to: '' });
  readonly applied = signal<Record<string, string>>({});
  readonly rows = signal<BackupItem[]>([]);
  readonly pagination = signal<Pagination>(EMPTY_PAGE);
  readonly page = signal(1);
  readonly pages = computed(() => this.pageList(this.pagination()));

  // details
  readonly selected = signal<BackupItem | null>(null);
  readonly detailError = signal('');
  readonly integrity = signal<IntegrityResult | null>(null);
  readonly detailBusy = signal(false);

  // schedule and settings
  readonly schedule = signal<BackupSchedule | null>(null);
  readonly retentionOptions = signal<number[]>([30, 60, 90, 180, 365]);
  readonly settingsForm = this.fb.nonNullable.group({ auto_backup: [false], frequency: ['daily' as 'daily' | 'weekly' | 'monthly'], retention_days: [90] });
  readonly settingsError = signal('');
  readonly settingsLoaded = signal(false);

  // restore
  readonly readiness = signal<Readiness | null>(null);
  readonly restorable = signal<BackupItem[]>([]);
  readonly pickedId = signal<number | null>(null);
  readonly picked = computed(() => this.restorable().find(b => b.id === this.pickedId()) ?? null);
  readonly passedChecksCount = computed(() => (this.readiness()?.checks ?? []).filter(c => c.ok).length);
  readonly failedChecksCount = computed(() => (this.readiness()?.checks ?? []).filter(c => !c.ok && !c.unknown).length);
  readonly pickedIntegrity = signal<IntegrityResult | null>(null);
  readonly restoreResult = signal<RestoreResult | null>(null);
  readonly acknowledged = signal(false);
  readonly restoreBusy = signal<'' | 'verify' | 'restore'>('');
  readonly recovery = signal<BackupActivity[]>([]);
  readonly recoveryPage = signal<Pagination>(EMPTY_PAGE);
  readonly recoveryPageNo = signal(1);
  readonly restoreError = signal('');

  // activity
  readonly events = signal<BackupActivity[]>([]);
  readonly eventPage = signal<Pagination>(EMPTY_PAGE);
  readonly eventPageNo = signal(1);
  readonly eventSearch = signal('');

  constructor() {
    this.loadSummary();
    this.loadHistory();
  }

  // ---- helpers ----
  num(n: number) { return n.toLocaleString('en-IN'); }
  statusLabel(b: BackupItem) { return b.status === 'running' && b.stale ? 'Stalled' : STATUS_LABEL[b.status]; }
  statusClass(b: BackupItem) { return b.status === 'running' && b.stale ? 'failed' : b.status; }
  stateLabel(s: ScheduleState) { return STATE_LABEL[s]; }
  freqLabel(f: string) { return FREQ_LABEL[f] ?? f; }
  private toDate(v: string | null | undefined) { return v ? new Date(v.includes('T') ? v : v.replace(' ', 'T')) : null; }
  fmtDateTime(v: string | null | undefined) {
    const d = this.toDate(v);
    return !d || isNaN(d.getTime()) ? '-' : `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}, ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
  }
  fmtDateOnly(v: string | null | undefined) {
    const d = this.toDate(v);
    return !d || isNaN(d.getTime()) ? 'None yet' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  fmtTimeOnly(v: string | null | undefined) {
    const d = this.toDate(v);
    return !d || isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  }
  activityIcon(desc: string) {
    const d = (desc || '').toLowerCase();
    if (d.includes('download')) return 'download';
    if (d.includes('integrity')) return 'verified';
    if (d.includes('restore')) return 'science';
    if (d.includes('setting') || d.includes('retention')) return 'tune';
    return 'cloud_done';
  }
  fmtSize(b: number | null | undefined) {
    if (b === null || b === undefined) return '-';
    if (b < 1024) return `${b} B`;
    if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
    if (b < 1073741824) return `${(b / 1048576).toFixed(1)} MB`;
    return `${(b / 1073741824).toFixed(2)} GB`;
  }
  fmtDuration(s: number | null) {
    if (s === null) return '-';
    if (s < 60) return `${s}s`;
    return `${Math.floor(s / 60)}m ${s % 60}s`;
  }
  initials(n: string) { return n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?'; }
  private pageList(p: Pagination): (number | '...')[] {
    const total = p.totalPages, cur = p.page;
    if (total <= 6) return Array.from({ length: total }, (_, i) => i + 1);
    const out: (number | '...')[] = [1];
    if (cur > 3) out.push('...');
    for (let i = Math.max(2, cur - 1); i <= Math.min(total - 1, cur + 1); i++) out.push(i);
    if (cur < total - 2) out.push('...');
    out.push(total);
    return out;
  }
  private message(e: unknown) {
    const err = e as HttpErrorResponse;
    return err?.status === 0 ? 'Cannot reach the server. Check your connection and try again.' : err?.error?.message || 'Something went wrong. Please try again.';
  }
  private fail(e: unknown) { this.error.set(this.message(e)); this.loading.set(false); this.tabLoading.set(false); this.saving.set(false); this.creating.set(false); }

  // ---- loading ----
  loadSummary() { this.service.summary().subscribe({ next: r => this.summary.set(r.data), error: e => this.fail(e) }); }
  loadHistory() {
    this.loading.set(true); this.error.set('');
    this.service.list({ ...this.applied(), page: this.page(), limit: 10 }).subscribe({
      next: r => { this.rows.set(r.data); this.pagination.set(r.pagination); this.loading.set(false); },
      error: e => this.fail(e),
    });
  }
  loadTab() {
    this.error.set('');
    const t = this.tab();
    if (t === 'history') return this.loadHistory();
    this.tabLoading.set(true);
    if (t === 'schedule' || t === 'settings') {
      this.service.schedule().subscribe({ next: r => { this.schedule.set(r.data); this.tabLoading.set(false); }, error: e => this.fail(e) });
      if (!this.settingsLoaded()) this.loadSettings();
    } else if (t === 'restore') {
      this.service.readiness().subscribe({ next: r => { this.readiness.set(r.data); this.tabLoading.set(false); }, error: e => this.fail(e) });
      this.service.list({ status: 'completed', limit: 100 }).subscribe({
        next: r => { this.restorable.set(r.data.filter(b => b.file_available)); if (!this.pickedId() && this.restorable().length) this.pickedId.set(this.restorable()[0].id); }, error: e => this.fail(e),
      });
      this.loadRecovery();
    } else {
      this.service.activity({ scope: 'all', search: this.eventSearch().trim(), page: this.eventPageNo(), limit: 10 }).subscribe({
        next: r => { this.events.set(r.data); this.eventPage.set(r.pagination); this.tabLoading.set(false); }, error: e => this.fail(e),
      });
    }
  }
  loadRecovery() {
    this.service.activity({ scope: 'recovery', page: this.recoveryPageNo(), limit: 5 }).subscribe({
      next: r => { this.recovery.set(r.data); this.recoveryPage.set(r.pagination); }, error: e => this.fail(e),
    });
  }
  loadSettings() {
    this.settingsApi.load().subscribe({
      next: r => {
        const b = r.data.settings.backup;
        this.settingsForm.reset({ auto_backup: b.auto_backup, frequency: b.frequency, retention_days: b.retention_days });
        if (r.data.options.backup_retention?.length) this.retentionOptions.set(r.data.options.backup_retention);
        this.settingsLoaded.set(true);
      },
      error: e => this.fail(e),
    });
  }
  reloadAll() { this.loadSummary(); this.loadTab(); }
  setTab(t: Tab) { this.tab.set(t); this.loadTab(); }
  goPage(p: number | '...', total: number) {
    if (p === '...' || p < 1 || p > total) return;
    this.page.set(p); this.loadHistory();
  }
  goEventPage(p: number) { if (p < 1 || p > this.eventPage().totalPages) return; this.eventPageNo.set(p); this.loadTab(); }
  goRecoveryPage(p: number) { if (p < 1 || p > this.recoveryPage().totalPages) return; this.recoveryPageNo.set(p); this.loadRecovery(); }
  searchEvents() { this.eventPageNo.set(1); this.loadTab(); }

  // ---- filters ----
  setDraft(key: 'search' | 'status' | 'type' | 'date_from' | 'date_to', value: string) { this.draft.update(d => ({ ...d, [key]: value })); }
  applyFilters() {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(this.draft())) if (v.trim()) out[k] = v.trim();
    this.applied.set(out); this.page.set(1); this.loadHistory();
  }
  resetFilters() {
    this.draft.set({ search: '', status: '', type: '', date_from: '', date_to: '' });
    this.applied.set({}); this.page.set(1); this.loadHistory();
  }

  // ---- create / retry ----
  createBackup() {
    if (this.creating()) return;
    this.creating.set(true); this.error.set('');
    this.service.create().subscribe({
      next: r => { this.creating.set(false); this.toast.success(`${r.data.code} completed (${this.fmtSize(r.data.size_bytes)}).`); this.page.set(1); this.reloadAll(); },
      error: e => { const msg = this.message(e); this.creating.set(false); this.reloadAll(); this.error.set(msg); },
    });
  }
  retry(b: BackupItem) {
    if (this.creating()) return;
    this.creating.set(true); this.detailError.set(''); this.error.set('');
    this.service.retry(b.id).subscribe({
      next: r => { this.creating.set(false); this.closeDetails(); this.toast.success(`Retry finished as ${r.data.code}.`); this.reloadAll(); },
      error: e => { const msg = this.message(e); this.creating.set(false); this.detailError.set(msg); this.reloadAll(); this.error.set(msg); },
    });
  }

  // ---- details, integrity, download ----
  openDetails(b: BackupItem) {
    this.selected.set(b); this.integrity.set(null); this.detailError.set('');
    this.detailDialog?.nativeElement.showModal();
  }
  closeDetails() { this.detailDialog?.nativeElement.close(); }
  verifyDetails() {
    const b = this.selected();
    if (!b || this.detailBusy()) return;
    this.detailBusy.set(true); this.detailError.set('');
    this.service.verify(b.id).subscribe({
      next: r => { this.detailBusy.set(false); this.integrity.set(r.data); },
      error: e => { this.detailBusy.set(false); this.detailError.set(this.message(e)); },
    });
  }
  download(b: BackupItem) {
    this.detailError.set('');
    this.service.download(b.id).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = b.name; a.click();
        URL.revokeObjectURL(url);
        this.toast.success(`${b.code} downloaded.`);
      },
      error: () => { const m = 'This backup file could not be downloaded.'; this.detailError.set(m); this.error.set(m); },
    });
  }

  // ---- schedule and settings ----
  saveSettings(patch: Partial<{ auto_backup: boolean }> = {}, confirmation?: string) {
    if (this.saving()) return;
    const v = { ...this.settingsForm.getRawValue(), ...patch };
    this.saving.set(true); this.settingsError.set('');
    const body = { auto_backup: v.auto_backup, frequency: v.frequency, retention_days: Number(v.retention_days), ...(confirmation ? { retention_confirmation: confirmation } : {}) };
    this.service.saveSettings(body).subscribe({
      next: r => {
        const b = r.data;
        this.settingsForm.reset({ auto_backup: b.auto_backup, frequency: b.frequency as 'daily' | 'weekly' | 'monthly', retention_days: b.retention_days });
        this.schedule.set(b);
        this.saving.set(false); this.toast.success('Backup settings saved.'); this.loadTab();
      },
      error: (e: HttpErrorResponse) => {
        this.saving.set(false);
        if (e.status === 409 && e.error?.code === 'retention_confirmation_required') return this.askRetention(e.error);
        this.settingsError.set(this.message(e));
        this.settingsForm.patchValue({ auto_backup: this.schedule()?.auto_backup ?? false });
      },
    });
  }
  toggleAuto() { this.saveSettings({ auto_backup: !this.settingsForm.controls.auto_backup.value }); }

  /** The server decides when a retention change needs confirmation and issues the one-time token. */
  submitSettings() { this.saveSettings(); }
  private askRetention(r: { from: number; to: number; affected_files: number; confirmation_token: string }) {
    this.retentionChange.set({ from: r.from, to: r.to, files: r.affected_files, token: r.confirmation_token });
    const d = this.retentionDialog?.nativeElement;
    if (d && typeof d.showModal === 'function') d.showModal(); else d?.setAttribute('open', '');
  }
  cancelRetention() { this.closeRetention(); this.retentionChange.set(null); this.settingsForm.patchValue({ retention_days: this.schedule()?.retention_days ?? 90 }); }
  confirmRetention() {
    const c = this.retentionChange();
    if (!c) return;
    this.closeRetention(); this.retentionChange.set(null);
    this.saveSettings({}, c.token);
  }
  private closeRetention() {
    const d = this.retentionDialog?.nativeElement;
    if (d && typeof d.close === 'function') d.close(); else d?.removeAttribute('open');
  }

  // ---- restore ----
  pick(id: string) { this.pickedId.set(id ? Number(id) : null); this.pickedIntegrity.set(null); this.restoreResult.set(null); this.acknowledged.set(false); this.restoreError.set(''); }
  verifyPicked() {
    const b = this.picked();
    if (!b || this.restoreBusy()) return;
    this.restoreBusy.set('verify'); this.restoreError.set('');
    this.service.verify(b.id).subscribe({
      next: r => { this.restoreBusy.set(''); this.pickedIntegrity.set(r.data); },
      error: e => { this.restoreBusy.set(''); this.restoreError.set(this.message(e)); },
    });
  }
  canRestoreTest() { return !!this.picked() && this.acknowledged() && !this.restoreBusy() && !!this.readiness()?.ready; }
  runRestoreTest() {
    const b = this.picked();
    if (!b || !this.canRestoreTest()) return;
    this.restoreBusy.set('restore'); this.restoreError.set(''); this.restoreResult.set(null);
    this.service.restoreCheck(b.id).subscribe({
      next: r => {
        this.restoreBusy.set(''); this.restoreResult.set(r.data); this.acknowledged.set(false);
        if (r.data.status === 'passed') this.toast.success(`${r.data.code} passed the isolated restore test.`);
        this.recoveryPageNo.set(1); this.loadRecovery(); this.service.readiness().subscribe({ next: x => this.readiness.set(x.data) });
      },
      error: e => { this.restoreBusy.set(''); this.restoreError.set(this.message(e)); },
    });
  }
}
