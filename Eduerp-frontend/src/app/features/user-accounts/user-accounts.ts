import { DecimalPipe } from '@angular/common';
import { Component, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { catchError, forkJoin, of } from 'rxjs';
import { AccountStatus, UserAccount, UserAccountQuery } from '../../core/models/user-account.model';
import { UserAccountService } from '../../core/services/user-account.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

@Component({
  selector: 'app-user-accounts',
  imports: [ReactiveFormsModule, DecimalPipe, SuccessToastComponent],
  styleUrl: './user-accounts.css',
  templateUrl: './user-accounts.html'
})
export class UserAccounts {
  private readonly service = inject(UserAccountService);
  private readonly notifications = inject(SuccessToastService);

  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('codeDialog') private codeDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('suspendDialog') private suspendDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('reactivateDialog') private reactivateDialog?: ElementRef<HTMLDialogElement>;

  readonly items = signal<UserAccount[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly serviceAvailable = signal(false);
  readonly error = signal('');
  readonly formError = signal('');
  readonly selected = signal<UserAccount | null>(null);
  readonly viewingAccount = signal<UserAccount | null>(null);
  readonly activationCode = signal<string | null>(null);
  readonly activationCodeIdentity = signal<UserAccount | null>(null);
  readonly page = signal(1);
  readonly total = signal<number | null>(null);
  readonly totalPages = signal(0);
  readonly search = signal('');
  readonly filterRole = signal('');
  readonly filterAccountStatus = signal<AccountStatus | ''>('');
  readonly sort = signal<'full_name' | 'institutional_id' | 'role' | 'created_at'>('full_name');
  readonly totalIdentities = signal<number | null>(null);
  readonly activeAccounts = signal<number | null>(null);
  readonly pendingActivation = signal<number | null>(null);
  readonly suspendedAccounts = signal<number | null>(null);
  readonly summaryError = signal(false);
  readonly currentAdminIdentityId = signal<number | null>(null);

  /** Returns a predicate that is true when the given account belongs to the current admin. */
  readonly isSelf = computed(() => {
    const id = this.currentAdminIdentityId();
    return (account: UserAccount) => id !== null && account.identity_id === id;
  });

  private summaryRequest = 0;
  private loadRequest = 0;

  constructor() {
    this.load();
    this.refreshSummary();
    this.loadCurrentAdmin();
  }

  loadCurrentAdmin(): void {
    this.service.getMyIdentity().pipe(catchError(() => of(null))).subscribe(response => {
      if (response?.success && response.data?.identity_id != null) {
        this.currentAdminIdentityId.set(response.data.identity_id);
      }
    });
  }

  load(): void {
    const request = ++this.loadRequest;
    this.loading.set(true);
    this.error.set('');
    const query: UserAccountQuery = {
      search: this.search().trim() || undefined,
      role: this.filterRole() || undefined,
      account_status: this.filterAccountStatus() || undefined,
      page: this.page(),
      limit: 10,
      sortBy: this.sort(),
      sortOrder: 'asc'
    };
    this.service.list(query).subscribe({
      next: response => {
        if (request !== this.loadRequest) return;
        this.loading.set(false);
        if (!response.success || !Array.isArray(response.data) || !response.pagination || !Number.isInteger(response.pagination.total) || !Number.isInteger(response.pagination.totalPages)) {
          this.serviceAvailable.set(false);
          this.items.set([]);
          this.total.set(null);
          this.error.set('The user accounts service returned an unexpected response.');
          return;
        }
        if (response.pagination.totalPages > 0 && this.page() > response.pagination.totalPages) {
          this.page.set(response.pagination.totalPages);
          this.load();
          return;
        }
        if (response.pagination.totalPages === 0) this.page.set(1);
        this.serviceAvailable.set(true);
        this.items.set(response.data);
        this.total.set(response.pagination.total);
        this.totalPages.set(response.pagination.totalPages);
      },
      error: (err: HttpErrorResponse) => {
        if (request !== this.loadRequest) return;
        this.loading.set(false);
        this.serviceAvailable.set(false);
        this.items.set([]);
        this.total.set(null);
        this.error.set(
          err.status === 404 || err.status === 0
            ? 'User accounts service is not available yet.'
            : 'Unable to load user accounts. Please try again.'
        );
      }
    });
  }

  refreshSummary(): void {
    const request = ++this.summaryRequest;
    const safeList = (query: UserAccountQuery) => this.service.list(query).pipe(catchError(() => of(null)));
    forkJoin({
      all: safeList({ page: 1, limit: 1 }),
      active: safeList({ page: 1, limit: 1, account_status: 'active' }),
      pending: safeList({ page: 1, limit: 1, account_status: 'pending_activation' }),
      suspended: safeList({ page: 1, limit: 1, account_status: 'suspended' })
    }).subscribe(result => {
      if (request !== this.summaryRequest) return;
      const valid = (r: typeof result.all) => !!r?.success && Array.isArray(r.data) && Number.isInteger(r.pagination?.total);
      this.totalIdentities.set(valid(result.all) ? result.all!.pagination.total : null);
      this.activeAccounts.set(valid(result.active) ? result.active!.pagination.total : null);
      this.pendingActivation.set(valid(result.pending) ? result.pending!.pagination.total : null);
      this.suspendedAccounts.set(valid(result.suspended) ? result.suspended!.pagination.total : null);
      this.summaryError.set(!valid(result.all) || !valid(result.active) || !valid(result.pending) || !valid(result.suspended));
    });
  }

  applyFilters(): void {
    this.page.set(1);
    this.load();
  }

  setSearch(value: string): void { this.search.set(value); }

  setFilterRole(value: string): void {
    this.filterRole.set(value);
    this.applyFilters();
  }

  setFilterAccountStatus(value: string): void {
    const valid: (AccountStatus | '')[] = ['', 'active', 'pending_activation', 'suspended', 'no_account', 'identity_inactive'];
    this.filterAccountStatus.set(valid.includes(value as AccountStatus) ? (value as AccountStatus | '') : '');
    this.applyFilters();
  }

  setSort(value: string): void {
    const valid = ['full_name', 'institutional_id', 'role', 'created_at'];
    if (valid.includes(value)) {
      this.sort.set(value as 'full_name' | 'institutional_id' | 'role' | 'created_at');
      this.applyFilters();
    }
  }

  changePage(delta: number): void {
    const p = this.page() + delta;
    if (p >= 1 && p <= this.totalPages()) {
      this.page.set(p);
      this.load();
    }
  }

  openView(account: UserAccount): void {
    this.viewingAccount.set(account);
    this.viewDialog?.nativeElement.showModal();
  }

  closeView(): void {
    this.viewDialog?.nativeElement.close();
  }

  generateCode(account: UserAccount): void {
    if (this.saving()) return;
    this.formError.set('');
    this.saving.set(true);
    this.service.generateActivationCode(account.identity_id).subscribe({
      next: response => {
        this.saving.set(false);
        if (!response.success || !response.data?.plainCode) {
          this.formError.set(response.message || 'Unable to generate activation code.');
          return;
        }
        this.activationCode.set(response.data.plainCode);
        this.activationCodeIdentity.set(account);
        this.viewDialog?.nativeElement.close();
        this.codeDialog?.nativeElement.showModal();
      },
      error: (err: HttpErrorResponse) => {
        this.saving.set(false);
        this.formError.set(this.validationMessage(err, 'Unable to generate activation code.'));
      }
    });
  }

  dismissCode(): void {
    this.activationCode.set(null);
    this.activationCodeIdentity.set(null);
    this.codeDialog?.nativeElement.close();
    this.load();
    this.refreshSummary();
  }

  copyCode(): void {
    const code = this.activationCode();
    if (code) navigator.clipboard.writeText(code).catch(() => {});
  }

  confirmSuspend(account: UserAccount): void {
    this.selected.set(account);
    this.formError.set('');
    this.suspendDialog?.nativeElement.showModal();
  }

  closeSuspend(): void {
    if (!this.saving()) this.suspendDialog?.nativeElement.close();
  }

  executeSuspend(): void {
    const account = this.selected();
    if (!account || this.saving()) return;
    this.saving.set(true);
    this.formError.set('');
    this.service.suspend(account.identity_id).subscribe({
      next: response => {
        this.saving.set(false);
        if (!response.success) { this.formError.set(response.message || 'Unable to suspend account.'); return; }
        this.suspendDialog?.nativeElement.close();
        this.notifications.success(`${account.full_name}'s account has been suspended.`);
        this.load();
        this.refreshSummary();
      },
      error: (err: HttpErrorResponse) => {
        this.saving.set(false);
        this.formError.set(this.validationMessage(err, 'Unable to suspend account.'));
      }
    });
  }

  confirmReactivate(account: UserAccount): void {
    this.selected.set(account);
    this.formError.set('');
    this.reactivateDialog?.nativeElement.showModal();
  }

  closeReactivate(): void {
    if (!this.saving()) this.reactivateDialog?.nativeElement.close();
  }

  executeReactivate(): void {
    const account = this.selected();
    if (!account || this.saving()) return;
    this.saving.set(true);
    this.formError.set('');
    this.service.reactivate(account.identity_id).subscribe({
      next: response => {
        this.saving.set(false);
        if (!response.success) { this.formError.set(response.message || 'Unable to reactivate account.'); return; }
        this.reactivateDialog?.nativeElement.close();
        this.notifications.success(`${account.full_name}'s account has been reactivated.`);
        this.load();
        this.refreshSummary();
      },
      error: (err: HttpErrorResponse) => {
        this.saving.set(false);
        this.formError.set(this.validationMessage(err, 'Unable to reactivate account.'));
      }
    });
  }

  validationMessage(error: HttpErrorResponse, fallback: string): string {
    const details = Array.isArray(error.error?.errors)
      ? error.error.errors.map((entry: { message?: unknown; msg?: unknown }) =>
          typeof entry.message === 'string' ? entry.message : typeof entry.msg === 'string' ? entry.msg : ''
        ).filter(Boolean).slice(0, 4)
      : [];
    return details.length
      ? details.join(' ')
      : typeof error.error?.message === 'string'
        ? error.error.message
        : fallback;
  }

  initials(name: string): string {
    return (name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('');
  }

  get firstRecord(): number { return this.items().length ? (this.page() - 1) * 10 + 1 : 0; }
  get lastRecord(): number { return this.items().length ? (this.page() - 1) * 10 + this.items().length : 0; }

  formatDateTime(value: string | null | undefined): string {
    if (!value) return 'Not recorded';
    const d = new Date(value);
    if (isNaN(d.getTime())) return 'Not recorded';
    const date = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const time = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    return date + ', ' + time;
  }

  formatDate(value: string | null | undefined): string {
    if (!value) return 'Not recorded';
    try {
      return new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch {
      return 'Not recorded';
    }
  }
}
