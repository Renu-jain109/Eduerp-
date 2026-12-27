import { Component, computed, inject, signal } from '@angular/core';
import { NoticeService } from '../../../core/services/notice.service';
import { Notice, NoticePriority } from '../../../core/models/notice.model';

type FeedNotice = Notice & { read_at: string | null };
type DateRange = '' | '7' | '30' | '365';
const PRIORITY_ORDER: Record<string, number> = { urgent: 0, important: 1, normal: 2 };

@Component({
  imports: [],
  selector: 'app-notices',
  styleUrls: ['../student-page.css', './notices.css'],
  templateUrl: './notices.html',
})
export class Notices {
  private readonly service = inject(NoticeService);
  readonly notices = signal<FeedNotice[]>([]);
  readonly error = signal('');
  readonly loading = signal(true);
  readonly readTracking = signal(false);
  readonly search = signal('');
  readonly priority = signal<'' | NoticePriority>('');
  readonly range = signal<DateRange>('');
  readonly expanded = signal<number | null>(null);

  readonly visible = computed(() => {
    const q = this.search().trim().toLowerCase(), p = this.priority(), r = this.range();
    const since = r ? Date.now() - Number(r) * 86_400_000 : 0;
    return this.notices()
      .filter(n => !p || n.priority === p)
      .filter(n => !since || this.time(n.publish_date) >= since)
      .filter(n => !q || [n.title, n.description, n.creator_name].some(v => (v || '').toLowerCase().includes(q)))
      .sort((a, b) => (PRIORITY_ORDER[a.priority] ?? 3) - (PRIORITY_ORDER[b.priority] ?? 3) || (b.publish_date || '').localeCompare(a.publish_date || ''));
  });
  /** Notices that close soon: an expiry date in the next 30 days, nearest first. */
  readonly closing = computed(() => {
    const now = Date.now(), until = now + 30 * 86_400_000;
    return this.notices().filter(n => n.expires_at && this.time(n.expires_at) >= now && this.time(n.expires_at) <= until)
      .sort((a, b) => this.time(a.expires_at!) - this.time(b.expires_at!)).slice(0, 4);
  });
  readonly priorityCounts = computed(() => (['urgent', 'important', 'normal'] as NoticePriority[]).map(id => ({ id, count: this.notices().filter(n => n.priority === id).length })));
  readonly unreadCount = computed(() => this.notices().filter(n => !n.read_at).length);

  constructor() { this.load(); }
  load(): void {
    this.loading.set(true);
    this.service.feed().subscribe({
      next: response => { this.notices.set(response.data); this.readTracking.set(response.read_tracking); this.loading.set(false); },
      error: () => { this.error.set('Could not load notices.'); this.loading.set(false); },
    });
  }
  markRead(id: number): void {
    this.service.markRead(id).subscribe({ next: () => this.load(), error: () => this.error.set('Could not mark this notice as read.') });
  }
  toggle(n: FeedNotice): void {
    const open = this.expanded() === n.id;
    this.expanded.set(open ? null : n.id);
    if (!open && this.readTracking() && !n.read_at) this.markRead(n.id);
  }
  setPriority(v: string): void { this.priority.set(v as '' | NoticePriority); }
  setRange(v: string): void { this.range.set(v as DateRange); }
  filterPriority(p: NoticePriority): void { this.priority.set(this.priority() === p ? '' : p); }

  private time(v: string): number { const t = new Date(v.length <= 10 ? v + 'T00:00:00' : v).getTime(); return isNaN(t) ? 0 : t; }
  date(v: string | null | undefined): string {
    if (!v) return '-';
    const d = new Date(v.length <= 10 ? v + 'T00:00:00' : v);
    return isNaN(d.getTime()) ? v : new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit', year: 'numeric' }).format(d);
  }
  label(s: string): string { return (s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
  icon(p: string): string { return p === 'urgent' ? 'campaign' : p === 'important' ? 'event_note' : 'article'; }
  audience(a: string): string { return a === 'all' ? 'Everyone' : a === 'students' ? 'Students' : this.label(a); }
}
