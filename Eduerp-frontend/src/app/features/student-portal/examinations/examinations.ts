import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, forkJoin, of } from 'rxjs';
import { AcademicYearService } from '../../../core/services/academic-year.service';
import { AdmitCard, ExamListRow, ExamResultRow, ExamTimetableRow, StudentServicesService } from '../../../core/services/student-services.service';

export type ExamTab = 'timetable' | 'cards' | 'results' | 'instructions';
export type PaperStatus = 'Upcoming' | 'Today' | 'Completed';

export interface Paper {
  row: ExamTimetableRow;
  date: Date;
  type: string;
  status: PaperStatus;
  card: AdmitCard | null;
}

const DAY = 86400000;

/** Student > Examinations: own exams, timetable, admit cards and published results only (server-scoped). */
@Component({ selector: 'app-examinations', imports: [], styleUrls: ['../student-page.css', './examinations.css'], templateUrl: './examinations.html' })
export class Examinations implements OnInit {
  private readonly api = inject(StudentServicesService);
  private readonly dr = inject(DestroyRef);
  private readonly years = inject(AcademicYearService);
  /** True when the header has no academic year selected (no year is flagged as current). */
  readonly headerYearMissing = computed(() => this.years.viewingYearId() === null);
  readonly tab = signal<ExamTab>('timetable');
  readonly loading = signal(true);
  readonly exams = signal<ExamListRow[] | null>(null);
  readonly timetable = signal<ExamTimetableRow[] | null>(null);
  readonly results = signal<ExamResultRow[] | null>(null);
  readonly cards = signal<AdmitCard[] | null>(null);

  readonly search = signal('');
  readonly semester = signal('');
  readonly examType = signal('');
  readonly detail = signal<Paper | null>(null);
  readonly cardView = signal<AdmitCard | null>(null);
  readonly bannerSrc = signal('images/student-images/examinations-hero-banner.png');
  readonly year = signal('');

  private readonly today = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })();

  readonly papers = computed<Paper[]>(() => {
    const types = new Map((this.exams() ?? []).map(e => [e.code, e.exam_type]));
    const cards = new Map((this.cards() ?? []).map(c => [c.code, c]));
    return (this.timetable() ?? []).map(row => {
      const date = new Date(`${String(row.exam_date).slice(0, 10)}T00:00:00`);
      const t = date.getTime();
      const status: PaperStatus = t < this.today.getTime() ? 'Completed' : t === this.today.getTime() ? 'Today' : 'Upcoming';
      return { row, date, type: types.get(row.code) ?? '', status, card: cards.get(row.code) ?? null };
    }).sort((a, b) => a.date.getTime() - b.date.getTime() || a.row.start_time.localeCompare(b.row.start_time));
  });

  readonly yearNames = computed(() => [...new Set((this.timetable() ?? []).map(r => r.academic_year_name).filter((x): x is string => !!x))].sort());
  /** Why the schedule is empty, from the data actually returned. */
  readonly emptyReason = computed(() => {
    const n = this.cards()?.length ?? 0;
    const base = 'The schedule lists only exams published for your current academic year, course and semester.';
    return n ? `${base} You have ${n} issued admit card${n > 1 ? 's' : ''}, which may belong to an exam outside that scope or one with no papers listed yet.` : base;
  });
  readonly facts = computed(() => {
    const n = this.next(); const out: string[] = [];
    if (n) {
      out.push(`Next paper: ${n.row.subject_name} on ${this.fmtDate(n.date)}, ${this.range(n.row)}.`);
      out.push(`Venue: ${n.row.room || 'not announced yet'}.`);
      out.push(n.card ? `Your admit card (${n.card.admit_card_number}) has been issued.` : 'No admit card has been issued for this exam yet.');
    }
    return out;
  });
  readonly semesters = computed(() => [...new Set((this.timetable() ?? []).map(r => r.semester_name).filter(Boolean))].sort());
  readonly examTypes = computed(() => [...new Set(this.papers().map(p => p.type).filter(Boolean))].sort());
  readonly visible = computed(() => {
    const q = this.search().trim().toLowerCase(), s = this.semester(), t = this.examType();
    return this.papers().filter(p => (!this.year() || p.row.academic_year_name === this.year()) && (!s || p.row.semester_name === s) && (!t || p.type === t) &&
      (!q || [p.row.subject_name, p.row.title, p.row.code].join(' ').toLowerCase().includes(q)));
  });
  readonly upcoming = computed(() => this.papers().filter(p => p.status !== 'Completed'));
  readonly completed = computed(() => this.papers().filter(p => p.status === 'Completed'));
  readonly next = computed(() => this.upcoming()[0] ?? null);
  readonly passed = computed(() => (this.results() ?? []).filter(r => !!Number(r.passed)).length);

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    const safe = <T>(o: import('rxjs').Observable<T>) => o.pipe(catchError(() => of(null)));
    forkJoin({ e: safe(this.api.exams()), t: safe(this.api.examTimetable()), r: safe(this.api.examResults()), c: safe(this.api.admitCards()) })
      .pipe(takeUntilDestroyed(this.dr)).subscribe(x => {
        this.exams.set(x.e); this.timetable.set(x.t); this.results.set(x.r); this.cards.set(x.c); this.loading.set(false);
      });
  }

  bannerFailed(): void { const fb = 'images/student-images/my-examinations-hero-art.svg'; if (this.bannerSrc() !== fb) this.bannerSrc.set(fb); }
  cardInfo(c: AdmitCard): string {
    const ps = this.papersOf(c);
    if (!ps.length) return 'No papers listed for your current semester';
    const up = ps.filter(p => p.status !== 'Completed');
    return up.length ? `${up.length} upcoming paper${up.length > 1 ? 's' : ''}` : 'All papers completed';
  }
  papersOf(card: AdmitCard): Paper[] { return this.papers().filter(p => p.row.code === card.code); }
  pct(r: ExamResultRow): string { return r.marks_obtained === null || !r.max_marks ? '-' : `${Math.round((Number(r.marks_obtained) / r.max_marks) * 1000) / 10}%`; }
  label(s: string): string { return (s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
  fmtDate(d: Date): string { return d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); }
  fmtTime(t: string | null | undefined): string {
    const m = /^(\d{1,2}):(\d{2})/.exec(t ?? ''); if (!m) return t || '—';
    const h = Number(m[1]); return `${((h + 11) % 12) + 1}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`;
  }
  range(r: ExamTimetableRow): string { return `${this.fmtTime(r.start_time)} – ${this.fmtTime(r.end_time)}`; }
  daysTo(p: Paper): number { return Math.round((p.date.getTime() - this.today.getTime()) / DAY); }
}
