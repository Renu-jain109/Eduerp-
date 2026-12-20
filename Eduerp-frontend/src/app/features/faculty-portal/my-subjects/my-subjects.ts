import { CommonModule } from '@angular/common';
import { Component, DestroyRef, ElementRef, HostListener, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';

import { AuthService } from '../../../core/services/auth.service';
import {
  FacultyTeachingService, OutcomeRow, SubjectOverview, SubjectResource, TeachingSubject, TeachingUnit,
} from '../../../core/services/faculty-teaching.service';

export type Tab = 'subjects' | 'syllabus';
type View = 'grid' | 'list';

@Component({
  selector: 'app-my-subjects',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './my-subjects.html',
  styleUrl: './my-subjects.css',
})
export class MySubjects implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly svc = inject(FacultyTeachingService);
  private readonly dr = inject(DestroyRef);

  @ViewChild('outcomesCard') outcomesCard?: ElementRef<HTMLElement>;

  readonly tab = signal<Tab>('subjects');
  readonly view = signal<View>('grid');
  readonly loading = signal(true);
  readonly error = signal('');
  readonly subjects = signal<TeachingSubject[]>([]);
  readonly selId = signal<number | null>(null);
  readonly overview = signal<SubjectOverview | null>(null);
  readonly outcomes = signal<OutcomeRow[]>([]);
  readonly resources = signal<SubjectResource[]>([]);
  readonly panelLoad = signal(false);
  readonly panelError = signal('');
  readonly expanded = signal<Set<number>>(new Set());
  readonly bannerOk = signal(true);
  readonly toast = signal('');
  search = '';

  readonly facultyName = computed(() => this.auth.user()?.name ?? '');
  readonly selected = computed(() => this.subjects().find(s => s.allocation_id === this.selId()) ?? null);

  /* KPI cards come from the allocation list only */
  readonly totalUnits = computed(() => this.subjects().reduce((n, s) => n + s.total_units, 0));
  readonly completedUnits = computed(() => this.subjects().reduce((n, s) => n + s.completed_units, 0));
  readonly coverage = computed(() => this.totalUnits() ? Math.round((this.completedUnits() / this.totalUnits()) * 100) : 0);
  readonly ring = computed(() => `conic-gradient(#7c3aed 0 ${this.coverage()}%, #e4dcf8 ${this.coverage()}% 100%)`);

  private readonly q = signal('');
  readonly program = signal('');
  readonly semester = signal('');
  readonly section = signal('');
  readonly menuOpen = signal(false);
  readonly openFilter = signal('');
  readonly filterDefs = computed(() => [
    { key: 'program', label: 'Program', value: this.program(), options: this.programs() },
    { key: 'semester', label: 'Semester', value: this.semester(), options: this.semesters() },
    { key: 'section', label: 'Section', value: this.section(), options: this.sections() },
  ]);

  private distinct(pick: (s: TeachingSubject) => string) {
    return [...new Set(this.subjects().map(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }
  readonly programs = computed(() => this.distinct(s => s.course_name));
  readonly semesters = computed(() => this.distinct(s => this.semesterLabel(s)));
  readonly sections = computed(() => this.distinct(s => this.placement(s)));

  readonly filtered = computed(() => {
    const q = this.q().trim().toLowerCase(), p = this.program(), sm = this.semester(), sc = this.section();
    return this.subjects().filter(s =>
      (!q || s.subject_name.toLowerCase().includes(q) || s.subject_code.toLowerCase().includes(q)) &&
      (!p || s.course_name === p) && (!sm || this.semesterLabel(s) === sm) && (!sc || this.placement(s) === sc));
  });

  /* Syllabus tab cards: the selected subject only */
  readonly topicsTotal = computed(() => (this.overview()?.units ?? []).reduce((n, u) => n + u.topics_total, 0));
  readonly topicsDone = computed(() => (this.overview()?.units ?? []).reduce((n, u) => n + u.topics_done, 0));
  readonly subjectRing = computed(() => {
    const p = this.overview()?.summary.completion_pct ?? 0;
    return `conic-gradient(#7c3aed 0 ${p}%, #e4dcf8 ${p}% 100%)`;
  });
  readonly referenceCount = computed(() => this.resources().filter(r => r.material_type === 'reference').length);
  readonly notesCount = computed(() => this.resources().filter(r => r.material_type === 'course_note' || r.material_type === 'lecture_note').length);

  ngOnInit() { this.loadSubjects(); }

  onSearch(v: string) { this.search = v; this.q.set(v); }

  loadSubjects() {
    this.loading.set(true); this.error.set('');
    this.svc.subjects().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => {
        this.subjects.set(r.subjects); this.loading.set(false);
        const keep = r.subjects.find(s => s.allocation_id === this.selId()) ?? r.subjects[0] ?? null;
        this.selId.set(keep?.allocation_id ?? null);
        if (keep) this.loadDetail();
      },
      error: e => { this.loading.set(false); this.error.set(e?.error?.message || 'Could not load your subjects.'); },
    });
  }

  loadDetail() {
    const id = this.selId(); if (!id) return;
    this.panelLoad.set(true); this.panelError.set('');
    this.overview.set(null); this.outcomes.set([]); this.resources.set([]);
    const fail = (e: any) => { this.panelError.set(e?.error?.message || 'Could not load the syllabus.'); return of(null); };
    this.svc.overview(id).pipe(takeUntilDestroyed(this.dr), catchError(fail)).subscribe(o => {
      this.panelLoad.set(false); if (o) this.overview.set(o);
    });
    this.svc.outcomes(id).pipe(takeUntilDestroyed(this.dr), catchError(() => of([] as OutcomeRow[]))).subscribe(o => this.outcomes.set(o ?? []));
    this.svc.resources(id).pipe(takeUntilDestroyed(this.dr), catchError(() => of([] as SubjectResource[]))).subscribe(r => this.resources.set(r ?? []));
  }

  setTab(t: Tab) { this.tab.set(t); }
  onTabKey(ev: KeyboardEvent) {
    if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
    ev.preventDefault();
    const n: Tab = this.tab() === 'subjects' ? 'syllabus' : 'subjects';
    this.tab.set(n);
    setTimeout(() => document.getElementById('ms-tab-' + n)?.focus());
  }

  @HostListener('document:click', ['$event']) onDocClick(ev: Event) { if (this.openFilter()) this.openFilter.set(''); if (this.menuOpen() && !(ev.target as HTMLElement).closest('.ms-select-card')) this.menuOpen.set(false); }
  @HostListener('document:keydown.escape') onEsc() { this.menuOpen.set(false); this.openFilter.set(''); }
  toggleFilter(key: string, ev: Event) { ev.stopPropagation(); this.menuOpen.set(false); this.openFilter.set(this.openFilter() === key ? '' : key); }
  setFilter(key: string, v: string) {
    (key === 'program' ? this.program : key === 'semester' ? this.semester : this.section).set(v);
    this.openFilter.set('');
  }

  pick(id: number | string) {
    this.menuOpen.set(false);
    this.selId.set(Number(id)); this.expanded.set(new Set()); this.loadDetail();
  }
  viewSyllabus(s: TeachingSubject) { this.pick(s.allocation_id); this.tab.set('syllabus'); }
  viewOutcomes(s: TeachingSubject) {
    this.pick(s.allocation_id); this.tab.set('syllabus');
    setTimeout(() => this.outcomesCard?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
  }

  facultyRole(s: TeachingSubject) { return s.subject_type === 'practical' ? 'Lab Faculty' : 'Course Faculty'; }
  /** Lab allocations show their batch; others show their section. */
  placement(s: TeachingSubject) {
    return s.subject_type === 'practical' && s.batch_name ? s.batch_name : this.strip(s.section_name, 'Section') ? `Section ${this.strip(s.section_name, 'Section')}` : '';
  }
  ringFor(p: number) { const c = p >= 100 ? '#16a34a' : p >= 50 ? '#7c3aed' : '#f59e0b'; return `conic-gradient(${c} 0 ${p}%, #e8e1f8 ${p}% 100%)`; }
  level(p: number) { return p >= 100 ? 'done' : p >= 50 ? 'mid' : 'low'; }
  strip(v: string | null | undefined, prefix: string) {
    const s = (v ?? '').trim();
    return s.replace(new RegExp(`^(?:${prefix})[\\s:\\-]+`, 'i'), '') || s;
  }
  semesterLabel(s: TeachingSubject) { return /sem/i.test(s.semester_name) ? s.semester_name : `Semester ${s.semester_name}`; }
  statusLabel(s: string) { return s === 'completed' ? 'Completed' : s === 'in_progress' ? 'In Progress' : 'Pending'; }
  unitPct(u: TeachingUnit) { return u.topics_total ? Math.round((u.topics_done / u.topics_total) * 100) : (u.status === 'completed' ? 100 : 0); }

  toggleExpand(u: TeachingUnit) {
    this.expanded.update(s => { const n = new Set(s); n.has(u.id) ? n.delete(u.id) : n.add(u.id); return n; });
  }
  toggleTopic(topicId: number) {
    this.svc.toggleTopic(topicId).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.loadDetail(); this.refreshCards(); },
      error: e => this.showToast(e?.error?.message || 'Could not update the topic.'),
    });
  }
  private refreshCards() {
    this.svc.subjects().pipe(takeUntilDestroyed(this.dr), catchError(() => of(null))).subscribe(r => { if (r) this.subjects.set(r.subjects); });
  }
  syncMaster() {
    const id = this.selId(); if (!id) return;
    this.svc.syncMaster(id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => { this.showToast(r.added ? `${r.added} unit(s) loaded from the official curriculum.` : 'Already up to date.'); this.loadDetail(); this.refreshCards(); },
      error: e => this.showToast(e?.error?.message || 'Could not load the official curriculum.'),
    });
  }

  /** The project has no PDF library: the print dialog offers "Save as PDF". */
  print() { window.print(); }

  showToast(msg: string) { this.toast.set(msg); setTimeout(() => { if (this.toast() === msg) this.toast.set(''); }, 4000); }
}
