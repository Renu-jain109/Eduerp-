import { CommonModule } from '@angular/common';
import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { ClassRoster, FacultyClass, FacultyClassYear, FacultyClassesService } from '../../../core/services/faculty-classes.service';

export type ClassTab = 'all' | 'theory' | 'practical';
type FilterKey = 'year' | 'program' | 'semester' | 'section';

/** Faculty > My Academics > My Classes. Read-only: allocations, sections and batches are managed by the administration. */
@Component({
  selector: 'app-faculty-my-classes',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './my-classes.html',
  styleUrl: './my-classes.css',
})
export class FacultyMyClasses implements OnInit {
  private readonly svc = inject(FacultyClassesService);
  private readonly router = inject(Router);
  private readonly dr = inject(DestroyRef);

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly forbidden = signal(false);
  readonly years = signal<FacultyClassYear[]>([]);
  readonly yearId = signal<number | null>(null);
  readonly classes = signal<FacultyClass[]>([]);
  readonly summary = signal<{ classes: number; students: number; subjects: number; sessions_week: number } | null>(null);

  readonly tab = signal<ClassTab>('all');
  readonly view = signal<'table' | 'cards'>('table');
  readonly program = signal('');
  readonly semester = signal('');
  readonly section = signal('');
  readonly search = signal('');
  readonly openFilter = signal<FilterKey | ''>('');
  readonly selId = signal<number | null>(null);
  readonly bannerOk = signal(true);

  readonly rosterOpen = signal(false);
  readonly roster = signal<ClassRoster | null>(null);
  readonly rosterLoading = signal(false);
  readonly rosterError = signal<string | null>(null);
  readonly rosterSearch = signal('');

  readonly tabs: { id: ClassTab; label: string }[] = [
    { id: 'all', label: 'All Classes' }, { id: 'theory', label: 'Theory' }, { id: 'practical', label: 'Practical / Lab' },
  ];

  private distinct(pick: (c: FacultyClass) => string) {
    return [...new Set(this.classes().map(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }
  readonly filterDefs = computed(() => [
    { key: 'program' as FilterKey, label: 'Program', value: this.program(), options: this.distinct(c => c.course_name) },
    { key: 'semester' as FilterKey, label: 'Semester', value: this.semester(), options: this.distinct(c => this.semLabel(c)) },
    { key: 'section' as FilterKey, label: 'Section', value: this.section(), options: this.distinct(c => this.placement(c)) },
  ]);
  readonly yearName = computed(() => this.years().find(y => y.id === this.yearId())?.name ?? '');
  readonly hasFilters = computed(() => !!(this.program() || this.semester() || this.section() || this.search().trim() || this.tab() !== 'all'));

  /** Classes after the filter bar, before the type tab (tab counts use this). */
  private readonly base = computed(() => {
    const p = this.program(), s = this.semester(), sec = this.section(), q = this.search().trim().toLowerCase();
    return this.classes().filter(c => (!p || c.course_name === p) && (!s || this.semLabel(c) === s) && (!sec || this.placement(c) === sec)
      && (!q || c.subject_name.toLowerCase().includes(q) || c.subject_code.toLowerCase().includes(q) || this.classLabel(c).toLowerCase().includes(q)));
  });
  readonly filtered = computed(() => this.base().filter(c => this.inTab(c, this.tab())));
  readonly tabCount = (t: ClassTab) => this.base().filter(c => this.inTab(c, t)).length;
  readonly selected = computed(() => this.classes().find(c => c.allocation_id === this.selId()) ?? null);

  readonly rosterRows = computed(() => {
    const q = this.rosterSearch().trim().toLowerCase();
    return (this.roster()?.students ?? []).filter(s => !q || s.full_name.toLowerCase().includes(q) || String(s.enrollment_no).toLowerCase().includes(q));
  });

  ngOnInit(): void { this.load(); }

  @HostListener('document:click', ['$event']) onDocClick(ev: Event) {
    if (this.openFilter() && !(ev.target as HTMLElement).closest('.mc-filter')) this.openFilter.set('');
  }
  @HostListener('document:keydown.escape') onEsc() { this.openFilter.set(''); this.rosterOpen.set(false); }

  load(): void {
    this.loading.set(true); this.error.set(null); this.forbidden.set(false);
    this.svc.list(this.yearId()).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => {
        this.years.set(d.academic_years); this.yearId.set(d.academic_year_id);
        this.classes.set(d.classes); this.summary.set(d.summary); this.loading.set(false);
        const keep = d.classes.find(c => c.allocation_id === this.selId());
        this.selId.set((keep ?? d.classes[0])?.allocation_id ?? null);
      },
      error: (e: HttpErrorResponse) => {
        this.loading.set(false);
        if (e.status === 401 || e.status === 403) { this.forbidden.set(true); return; }
        this.error.set(e.error?.message || 'Could not load your classes.');
      },
    });
  }

  inTab(c: FacultyClass, t: ClassTab) {
    if (t === 'all') return true;
    const lab = c.subject_type === 'practical' || !!c.batch_id;
    return t === 'practical' ? lab : !lab;
  }
  typeLabel(c: FacultyClass) { return c.subject_type === 'practical' ? 'Practical' : c.subject_type === 'theory_practical' ? 'Theory + Practical' : 'Theory'; }
  isLab(c: FacultyClass) { return c.subject_type === 'practical' || !!c.batch_id; }
  semLabel(c: FacultyClass) { return /sem/i.test(c.semester_name) ? c.semester_name : `Sem ${c.semester_name}`; }
  /** Lab batches show the batch; other classes show the section, without a doubled "Section" prefix. */
  placement(c: FacultyClass) {
    if (c.batch_name) return c.batch_name;
    const s = (c.section_name || '').replace(/^section[\s:-]+/i, '');
    return s ? `Section ${s}` : '';
  }
  classLabel(c: FacultyClass) { return [c.course_name, this.semLabel(c), this.placement(c)].filter(Boolean).join(' · '); }

  toggleFilter(key: FilterKey, ev: Event) { ev.stopPropagation(); this.openFilter.set(this.openFilter() === key ? '' : key); }
  setFilter(key: FilterKey, v: string) {
    if (key === 'year') { this.openFilter.set(''); if (Number(v) !== this.yearId()) { this.yearId.set(Number(v)); this.clearFilters(); this.load(); } return; }
    ({ program: this.program, semester: this.semester, section: this.section } as const)[key].set(v);
    this.openFilter.set('');
  }
  clearFilters() { this.program.set(''); this.semester.set(''); this.section.set(''); this.search.set(''); this.tab.set('all'); }

  select(c: FacultyClass) { this.selId.set(c.allocation_id); }

  openRoster(c: FacultyClass) {
    this.selId.set(c.allocation_id); this.rosterOpen.set(true); this.rosterSearch.set('');
    this.roster.set(null); this.rosterError.set(null); this.rosterLoading.set(true);
    this.svc.roster(c.allocation_id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => { this.roster.set(r); this.rosterLoading.set(false); },
      error: (e: HttpErrorResponse) => { this.rosterLoading.set(false); this.rosterError.set(e.error?.message || 'Could not load the roster.'); },
    });
  }
  statusLabel(s: string) { return s === 'needs_attention' ? 'Needs attention' : s === 'on_track' ? 'On track' : 'No records yet'; }

  go(path: string) { this.router.navigateByUrl(path); }
}
