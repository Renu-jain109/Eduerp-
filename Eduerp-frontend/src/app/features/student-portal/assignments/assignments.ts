import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AssignmentContext, AssignmentState, StudentAssignment, StudentServicesService } from '../../../core/services/student-services.service';

/** Student > Assignments: published work of the student's own classes; submit once; marks appear after faculty review. */
@Component({ selector: 'app-assignments', imports: [], styleUrls: ['../student-page.css', './assignments.css'], templateUrl: './assignments.html' })
export class Assignments implements OnInit {
  private readonly api = inject(StudentServicesService);
  private readonly dr = inject(DestroyRef);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly rows = signal<StudentAssignment[]>([]);
  readonly filter = signal<'all' | 'todo' | AssignmentState>('all');
  readonly search = signal('');
  /** Subject filter by name. "?subject=<name>" comes from My Subjects. */
  readonly subject = signal(inject(ActivatedRoute, { optional: true })?.snapshot.queryParamMap.get('subject') ?? '');
  readonly sortDir = signal<'asc' | 'desc'>('asc');
  readonly context = signal<AssignmentContext | null>(null);
  readonly bannerSrc = signal('images/student-images/my-assignments-hero-banner.png');
  readonly tabHints = { todo: 'Pending and overdue assignments you can still submit', submitted: 'Submitted and waiting for faculty review', graded: 'Reviewed by faculty' };
  readonly open = signal<StudentAssignment | null>(null);
  readonly answer = signal('');
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly toast = signal('');

  readonly count = (s: AssignmentState) => this.rows().filter(r => r.state === s).length;
  readonly todoCount = computed(() => this.count('pending') + this.count('overdue'));
  readonly subjects = computed(() => [...new Set(this.rows().map(r => r.subject_name))].sort());
  readonly visible = computed(() => {
    const f = this.filter(), q = this.search().trim().toLowerCase(), s = this.subject();
    const list = this.rows().filter(r =>
      (f === 'all' || (f === 'todo' ? (r.state === 'pending' || r.state === 'overdue') : r.state === f)) &&
      (!s || r.subject_name === s) &&
      (!q || [r.title, r.subject_name, r.faculty_name ?? '', r.code].join(' ').toLowerCase().includes(q)));
    const dir = this.sortDir() === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => (this.ts(a.due_at) - this.ts(b.due_at)) * dir);
  });
  /** Nearest open deadline: earliest upcoming pending assignment, else the oldest overdue one. */
  readonly nextDeadline = computed(() => {
    const open = this.rows().filter(r => r.state === 'pending' || r.state === 'overdue').sort((a, b) => this.ts(a.due_at) - this.ts(b.due_at));
    return open.find(r => r.state === 'pending') ?? open[0] ?? null;
  });
  readonly activity = computed(() => {
    const ev: { kind: 'Assigned' | 'Submitted' | 'Graded'; icon: string; title: string; when: string; ts: number }[] = [];
    for (const r of this.rows()) {
      if (r.publish_at) ev.push({ kind: 'Assigned', icon: 'assignment', title: r.title, when: r.publish_at, ts: this.ts(r.publish_at) });
      if (r.submission) ev.push({ kind: 'Submitted', icon: 'upload', title: r.title, when: r.submission.submitted_at, ts: this.ts(r.submission.submitted_at) });
    }
    return ev.sort((a, b) => b.ts - a.ts).slice(0, 4);
  });
  readonly feedback = computed(() => this.rows().filter(r => r.submission && (r.submission.feedback || r.submission.marks !== null)).slice(0, 2));

  ts(v: string | null | undefined): number { const t = new Date(String(v ?? '').replace(' ', 'T')).getTime(); return isNaN(t) ? 0 : t; }
  date(v: string | null | undefined, withTime = false): string {
    const t = this.ts(v); if (!t) return '—';
    return new Date(t).toLocaleDateString('en-US', withTime ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric' });
  }
  month(v: string): string { return new Date(this.ts(v)).toLocaleDateString('en-US', { month: 'short' }).toUpperCase(); }
  day(v: string): string { return String(new Date(this.ts(v)).getDate()); }
  weekday(v: string): string { return new Date(this.ts(v)).toLocaleDateString('en-US', { weekday: 'short' }); }
  time(v: string): string { return new Date(this.ts(v)).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }); }
  stepDone(r: StudentAssignment, step: 'submit' | 'feedback'): boolean { return step === 'submit' ? !!r.submission : !!r.submission && r.submission.marks !== null; }
  /** Hero image: the approved PNG when present, otherwise the bundled SVG artwork. */
  bannerFailed(): void { const fb = 'images/student-images/my-assignments-hero-art.svg'; if (this.bannerSrc() !== fb) this.bannerSrc.set(fb); }
  ngOnInit(): void { this.load(); }
  load(): void {
    this.loading.set(true); this.error.set('');
    this.api.assignments().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.rows.set(d.data); this.context.set(d.context ?? null); this.loading.set(false); },
      error: (e: HttpErrorResponse) => { this.loading.set(false); this.error.set(e.error?.message || 'Could not load your assignments.'); },
    });
  }
  view(r: StudentAssignment): void { this.open.set(r); this.answer.set(''); this.formError.set(''); }
  close(): void { this.open.set(null); }
  submit(): void {
    const a = this.open();
    if (!a) return;
    const text = this.answer().trim();
    if (!text) { this.formError.set('Write your answer or a note for your faculty.'); return; }
    this.saving.set(true); this.formError.set('');
    this.api.submit(a.id, text).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: updated => { this.saving.set(false); this.rows.update(list => list.map(x => (x.id === updated.id ? updated : x))); this.open.set(updated); this.toast.set('Assignment submitted.'); },
      error: (e: HttpErrorResponse) => { this.saving.set(false); this.formError.set(e.error?.message || 'Could not submit. Try again.'); },
    });
  }
  chip(s: AssignmentState): string { return { pending: 'info', overdue: 'bad', submitted: 'warn', graded: 'ok', closed: '' }[s]; }
  label(s: AssignmentState): string { return { pending: 'Pending', overdue: 'Overdue', submitted: 'Submitted', graded: 'Graded', closed: 'Closed' }[s]; }
}
