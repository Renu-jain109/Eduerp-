import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../../core/api-config';
import { RouterLink } from '@angular/router';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

interface NotificationItem {
  id: string; category: string; title: string; message: string;
  created_at: string; read_at: string | null; navigation_path: string | null;
}
interface NotificationPage { data: NotificationItem[]; total: number; total_count: number; unread_count: number }
interface NotificationPreferences {
  email_notifications: boolean;
  in_app_notifications: boolean;
  notice_alerts: boolean;
  academic_alerts: boolean;
  persisted?: boolean;
}

const CATEGORIES = ['notice', 'event'] as const;

@Component({
  selector: 'app-notifications',
  imports: [DatePipe, RouterLink, SuccessToastComponent],
  templateUrl: './notifications.html',
  styleUrl: './notifications.css',
})
export class Notifications {
  private readonly http = inject(HttpClient);
  private readonly toast = inject(SuccessToastService);

  readonly items = signal<NotificationItem[]>([]);
  readonly error = signal('');
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly unread = signal(0);
  readonly total = signal(0);
  readonly totalCount = signal(0);
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly pageSize = 20;
  readonly categories = CATEGORIES;
  readonly category = signal('');
  readonly search = signal('');
  readonly onlyUnread = signal(false);
  readonly view = signal<'list' | 'card'>('list');
  readonly selected = signal<NotificationItem | null>(null);
  readonly preferences = signal<NotificationPreferences>({
    email_notifications: true,
    in_app_notifications: true,
    notice_alerts: true,
    academic_alerts: true,
  });
  readonly prefsSaving = signal(false);
  readonly prefsError = signal('');
  private readonly detailsDialog = viewChild<ElementRef<HTMLDialogElement>>('detailsDialog');
  private request = 0;

  readonly readCount = computed(() => {
    const unread = this.unread();
    const read = unread === null ? NaN : this.totalCount() - unread; return Number.isFinite(read) ? Math.max(0, read) : null;
  });

  constructor() {
    this.load();
    this.loadPreferences();
  }

  loadPreferences(): void {
    this.http.get<{ success: boolean; data: NotificationPreferences }>(`${API_BASE_URL}/notifications/preferences`, { withCredentials: true })
      .subscribe({
        next: res => {
          if (res?.data) this.preferences.set(res.data);
        },
        error: () => {
          // Keep defaults silently if preferences endpoint is unavailable
        },
      });
  }

  togglePreference(key: keyof Omit<NotificationPreferences, 'persisted'>): void {
    this.preferences.update(p => ({ ...p, [key]: !p[key] }));
  }

  savePreferences(): void {
    this.prefsSaving.set(true);
    this.prefsError.set('');
    const { email_notifications, in_app_notifications, notice_alerts, academic_alerts } = this.preferences();
    this.http.put<{ success: boolean; data: NotificationPreferences }>(
      `${API_BASE_URL}/notifications/preferences`,
      { email_notifications, in_app_notifications, notice_alerts, academic_alerts },
      { withCredentials: true }
    ).subscribe({
      next: res => {
        if (res?.data) this.preferences.set(res.data);
        this.prefsSaving.set(false);
        this.toast.success('Notification preferences updated.');
      },
      error: (err) => {
        this.prefsSaving.set(false);
        this.prefsError.set(err?.error?.message || 'Unable to save preferences.');
      },
    });
  }

  load(): void {
    const seq = ++this.request;
    this.loading.set(true);
    this.error.set('');
    let params = new HttpParams().set('page', this.page()).set('limit', this.pageSize);
    if (this.category()) params = params.set('category', this.category());
    if (this.onlyUnread()) params = params.set('unread', 'true');
    if (this.search().trim()) params = params.set('search', this.search().trim());
    this.http.get<NotificationPage>(`${API_BASE_URL}/notifications`, { params, withCredentials: true }).subscribe({
      next: r => {
        if (seq !== this.request) return;
        const rows = Array.isArray(r.data) ? r.data : [];
        this.items.set(rows);
        this.total.set(r.total);
        this.totalCount.set(r.total_count ?? r.total);
        this.pages.set(Math.max(1, Math.ceil((r.total || 0) / this.pageSize)));
        this.unread.set(r.unread_count);
        this.error.set('');
        this.loading.set(false);
      },
      error: () => {
        if (seq !== this.request) return;
        this.loading.set(false);
        this.error.set('Notifications are unavailable. Please contact your administrator.');
      },
    });
  }

  apply(): void { this.page.set(1); this.load(); }

  clearFilters(): void {
    this.search.set('');
    this.category.set('');
    this.onlyUnread.set(false);
    this.apply();
  }

  refresh(): void { this.load(); }

  move(delta: number): void {
    const next = this.page() + delta;
    if (!this.loading() && next >= 1 && next <= this.pages()) { this.page.set(next); this.load(); }
  }

  async open(item: NotificationItem): Promise<void> {
    this.selected.set({ ...item });
    if (!item.read_at) {
      await this.mark(item);
      this.selected.update(current => current ? { ...current, read_at: item.read_at } : current);
    }
    this.detailsDialog()?.nativeElement.showModal();
  }

  close(): void { this.detailsDialog()?.nativeElement.close(); }

  mark(item: NotificationItem): Promise<void> {
    if (this.busy() || item.read_at) return Promise.resolve();
    const [kind, id] = item.id.split(':');
    this.busy.set(true);
    return new Promise(resolve => {
      this.http.post(`${API_BASE_URL}/notifications/${kind}/${id}/read`, null, { withCredentials: true }).subscribe({
        next: () => { this.busy.set(false); item.read_at = item.read_at ?? new Date().toISOString(); this.unread.update(v => Math.max(0, v - 1)); resolve(); },
        error: () => { this.busy.set(false); this.error.set('Could not update notification.'); resolve(); },
      });
    });
  }

  markAll(): void {
    if (this.busy() || !this.unread()) return;
    this.busy.set(true);
    this.http.post(`${API_BASE_URL}/notifications/read-all`, null, { withCredentials: true }).subscribe({
      next: () => {
        this.busy.set(false);
        this.toast.success('All notifications were marked as read.');
        this.load();
      },
      error: () => { this.busy.set(false); this.error.set('Could not update notifications.'); },
    });
  }

  safePath(path: string | null): string | null {
    return path && /^\/(admin|faculty|student)\/[a-z0-9/-]+$/.test(path) ? path : null;
  }

  categoryLabel(category: string): string {
    return { notice: 'Notice / Announcement', event: 'System Event' }[category] ?? category;
  }
}
