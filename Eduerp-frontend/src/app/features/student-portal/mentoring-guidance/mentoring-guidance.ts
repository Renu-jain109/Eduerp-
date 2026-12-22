import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { StudentMentoring, StudentServicesService } from '../../../core/services/student-services.service';

type Session = StudentMentoring['sessions'][number];
type Plan = StudentMentoring['plans'][number];

/** Student > Mentoring & Guidance: assigned mentor, sessions and follow-ups. Mentor notes are never sent to students. */
@Component({ selector: 'app-mentoring-guidance', imports: [RouterLink], styleUrls: ['../student-page.css', './mentoring-guidance.css'], templateUrl: './mentoring-guidance.html' })
export class MentoringGuidance implements OnInit {
  private readonly api = inject(StudentServicesService);
  private readonly dr = inject(DestroyRef);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly data = signal<StudentMentoring | null>(null);
  readonly tab = signal<'sessions' | 'followups'>('sessions');
  readonly search = signal('');
  readonly statusFilter = signal('');
  readonly openId = signal<number | null>(null);

  private readonly today = new Date().toISOString().slice(0, 10);
  readonly sessions = computed(() => [...(this.data()?.sessions ?? [])].sort((a, b) => (b.session_date + (b.session_time ?? '')).localeCompare(a.session_date + (a.session_time ?? ''))));
  readonly upcoming = computed(() => this.sessions().filter(s => s.status === 'scheduled' && s.session_date >= this.today)
    .sort((a, b) => (a.session_date + (a.session_time ?? '')).localeCompare(b.session_date + (b.session_time ?? ''))));
  readonly next = computed(() => this.upcoming()[0] ?? null);
  readonly pastCount = computed(() => this.sessions().length - this.upcoming().length);
  readonly statuses = computed(() => [...new Set(this.sessions().map(s => s.status))]);
  readonly visibleSessions = computed(() => {
    const q = this.search().trim().toLowerCase(), st = this.statusFilter();
    return this.sessions().filter(s => (!st || s.status === st) && (!q || this.caseTitle(s.case_id).toLowerCase().includes(q)));
  });
  readonly initials = computed(() => (this.data()?.mentor?.name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join(''));

  ngOnInit(): void { this.load(); }
  load(): void {
    this.loading.set(true); this.error.set('');
    this.api.mentoring().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.data.set(d); this.loading.set(false); },
      error: (e: HttpErrorResponse) => { this.loading.set(false); this.error.set(e.error?.message || 'Could not load mentoring details.'); },
    });
  }
  toggle(id: number): void { this.openId.set(this.openId() === id ? null : id); }
  caseTitle(id: number): string { return this.data()?.cases.find(c => c.id === id)?.title ?? ''; }
  caseCategory(id: number): string { return this.label(this.data()?.cases.find(c => c.id === id)?.category ?? ''); }
  sessionTitle(s: Session): string { return this.caseTitle(s.case_id) || 'Mentoring session'; }
  label(s: string): string { return (s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
  chip(s: string): string { return { scheduled: 'info', completed: 'ok', cancelled: 'bad', active: 'warn', resolved: 'ok', open: 'info', done: 'ok', in_progress: 'warn' }[s] ?? ''; }
  planChip(p: Plan): string { return p.overdue ? 'bad' : p.status === 'open' ? 'warn' : this.chip(p.status); }
  planLabel(p: Plan): string { return p.overdue ? 'Overdue' : p.status === 'open' ? 'In Progress' : this.label(p.status); }

  date(v: string | null | undefined, long = true): string {
    if (!v) return '-';
    const d = new Date(v.slice(0, 10) + 'T00:00:00Z');
    return isNaN(d.getTime()) ? v : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: long ? 'long' : 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
  }
  private clock(mins: number): string {
    const h = Math.floor(mins / 60) % 24, m = mins % 60;
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  }
  /** "3:00 PM - 3:30 PM" when a duration is known, otherwise only the start time. */
  time(s: Session): string {
    if (!s.session_time) return '';
    const [h, m] = s.session_time.split(':').map(Number);
    if (isNaN(h)) return s.session_time;
    const start = h * 60 + (m || 0);
    return s.duration_minutes ? `${this.clock(start)} - ${this.clock(start + s.duration_minutes)}` : this.clock(start);
  }
  startTime(s: Session): string { return this.time(s).split(' - ')[0]; }
}
