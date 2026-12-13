import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, forkJoin, map, of, switchMap } from 'rxjs';

import { AuthService } from '../../../core/services/auth.service';
import { DashboardService } from '../../../core/services/dashboard.service';
import { SubjectAllocationService, Allocation } from '../../../core/services/subject-allocation.service';
import { AttendanceService } from '../../../core/services/attendance.service';
import { FacultyService } from '../../../core/services/faculty.service';
import { SyllabusService, SyllabusUnit, StudyMaterial, CourseOutcome, SyllabusSummary } from '../../../core/services/syllabus.service';

export type TabView = 'grid' | 'tracker' | 'outcomes';

export interface SubjectCard {
  allocation: Allocation;
  summary: SyllabusSummary;
  attendancePct: number | null;
  outcomes: CourseOutcome[];
}

@Component({
  selector: 'app-my-subjects',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './my-subjects.html',
  styleUrl: './my-subjects.css',
})
export class MySubjects implements OnInit {
  readonly materialFile = signal<File | null>(null);
  selectMaterialFile(event: Event): void { const file=(event.target as HTMLInputElement).files?.[0] ?? null; this.materialFile.set(file); if(file && !this.newMaterialName().trim()) this.newMaterialName.set(file.name); }
  private readonly auth     = inject(AuthService);
  private readonly dash     = inject(DashboardService);
  private readonly allocSvc = inject(SubjectAllocationService);
  private readonly attendSvc= inject(AttendanceService);
  private readonly facSvc   = inject(FacultyService);
  private readonly sylSvc   = inject(SyllabusService);
  private readonly dr       = inject(DestroyRef);

  /* ── Filters ── */
  readonly activeTab      = signal<TabView>('grid');
  readonly selectedYearId = signal('');
  readonly selectedSemId  = signal('');
  readonly programFilter  = signal('');
  readonly typeFilter     = signal('');
  readonly searchQuery    = signal('');
  readonly trackerPage    = signal(1);
  readonly pageSize       = 10;
  academicYears: { id: number; label: string }[] = [];
  readonly yearsLoading   = signal(true);
  readonly dataLoading    = signal(true);
  readonly currentYearLabel = signal('—');
  readonly facId          = signal<number | null>(null);

  /* ── Cards ── */
  readonly cards = signal<SubjectCard[]>([]);

  /* ── Syllabus popup ── */
  readonly syllabusOpen    = signal(false);
  readonly syllabusCard    = signal<SubjectCard | null>(null);
  readonly syllabusUnits   = signal<SyllabusUnit[]>([]);
  readonly syllabusMats    = signal<StudyMaterial[]>([]);
  readonly syllabusLoading = signal(false);
  readonly newMaterialName = signal('');
  readonly newMaterialType = signal<'course_note' | 'lecture_note' | 'reference' | 'assignment'>('course_note');
  readonly newMaterialUnit = signal<number | null>(null);
  readonly addingMaterial  = signal(false);

  /* ── Add Unit popup ── */
  readonly addUnitOpen      = signal(false);
  readonly addUnitAllocId   = signal<number | null>(null);
  readonly addUnitAllocLabel= signal('');
  readonly addUnitTitle     = signal('');
  readonly addUnitHours     = signal(0);
  readonly addUnitOutcomeId = signal<number | null>(null);
  readonly addUnitMaterial  = signal('');
  readonly addUnitOutcomes  = signal<CourseOutcome[]>([]);
  readonly addingUnit       = signal(false);
  readonly addUnitError     = signal('');

  /* ── KPI ── */
  readonly assignedCount  = computed(() => this.cards().length);
  readonly totalCredits   = computed(() => this.cards().reduce((s, c) => s + 4, 0)); // 4cr default
  readonly weeklyHrsTotal = computed(() => this.cards().reduce((s, c) => s + 4, 0));
  readonly avgSyllabus    = computed(() => {
    const c = this.cards(); if (!c.length) return 0;
    return Math.round(c.reduce((s, x) => s + x.summary.completion_pct, 0) / c.length);
  });

  /* ── Filtered for tracker ── */
  readonly filteredCards = computed(() => {
    const q = this.searchQuery().toLowerCase();
    const prog = this.programFilter();
    return this.cards().filter(c => {
      if (prog && c.allocation.course_name !== prog) return false;
      if (q && !c.allocation.subject_code.toLowerCase().includes(q) &&
               !c.allocation.subject_name.toLowerCase().includes(q)) return false;
      return true;
    });
  });

  readonly trackerRows = computed(() => {
    const all = this.filteredCards();
    const start = (this.trackerPage() - 1) * this.pageSize;
    return all.slice(start, start + this.pageSize);
  });

  readonly trackerTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredCards().length / this.pageSize))
  );

  readonly uniquePrograms = computed(() =>
    [...new Set(this.cards().map(c => c.allocation.course_name))]
  );

  /* ── toast ── */
  readonly toastMsg = signal('');

  ngOnInit() { this.loadYears(); }

  loadYears() {
    this.yearsLoading.set(true);
    this.dash.getAcademicYears().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: years => {
        this.yearsLoading.set(false);
        this.academicYears = years.map(y => ({ id: y.id, label: y.name }));
        const cur = years.find(y => y.is_current === true || Number(y.is_current) === 1) ?? years[0];
        this.selectedYearId.set(cur ? String(cur.id) : '');
        this.currentYearLabel.set(cur?.name ?? '—');
        this.resolveFaculty();
      },
      error: () => { this.yearsLoading.set(false); this.resolveFaculty(); }
    });
  }

  private resolveFaculty() {
    const uid = this.auth.user()?.id;
    if (!uid) { this.loadCards(null); return; }
    this.facSvc.list({ identity_id: uid }).pipe(
      takeUntilDestroyed(this.dr), catchError(() => of(null))
    ).subscribe(res => {
      const id = res?.data?.[0]?.id ?? null;
      this.facId.set(id);
      this.loadCards(id);
    });
  }

  private loadCards(facultyId: number | null) {
    this.dataLoading.set(true);
    const q: Record<string, string | number> = { status: 'active', limit: 100 };
    if (this.selectedYearId()) q['academic_year_id'] = this.selectedYearId();
    if (facultyId) q['faculty_id'] = facultyId;
    if (this.selectedSemId()) q['semester_id'] = this.selectedSemId();

    this.allocSvc.list(q).pipe(
      takeUntilDestroyed(this.dr), catchError(() => of(null))
    ).subscribe(res => {
      const allocs: Allocation[] = res?.data ?? [];
      if (!allocs.length) { this.cards.set([]); this.dataLoading.set(false); return; }
      this.buildCards(allocs);
    });
  }

  private buildCards(allocs: Allocation[]) {
    const summaryReqs = allocs.map(a =>
      this.sylSvc.getSummary(a.id).pipe(catchError(() =>
        of({ success: true, data: { total_units:0, completed_units:0, total_hours:0, completed_hours:0, completion_pct:0 } })
      ))
    );
    const attendReqs = allocs.map(a =>
      this.attendSvc.summary({ allocation_id: a.id }).pipe(catchError(() => of(null)))
    );
    const outcomeReqs = allocs.map(a =>
      this.sylSvc.getOutcomes(a.course_subject_id).pipe(catchError(() => of({ success: true, data: [] })))
    );

    forkJoin([...summaryReqs, ...attendReqs, ...outcomeReqs])
      .pipe(takeUntilDestroyed(this.dr))
      .subscribe(results => {
        const n = allocs.length;
        const summaries = results.slice(0, n) as any[];
        const attends   = results.slice(n, 2*n) as any[];
        const outcomes  = results.slice(2*n) as any[];

        const built: SubjectCard[] = allocs.map((a, i) => ({
          allocation:    a,
          summary:       summaries[i]?.data ?? { total_units:0, completed_units:0, total_hours:0, completed_hours:0, completion_pct:0 },
          attendancePct: attends[i]?.data?.percentage ?? null,
          outcomes:      outcomes[i]?.data ?? [],
        }));
        this.cards.set(built);
        this.dataLoading.set(false);
      });
  }

  onYearChange(id: string) {
    this.selectedYearId.set(id);
    this.currentYearLabel.set(this.academicYears.find(y => String(y.id) === id)?.label ?? '—');
    this.loadCards(this.facId());
  }

  onSemChange(id: string) { this.selectedSemId.set(id); this.loadCards(this.facId()); }

  /* ── Open Syllabus popup ── */
  openSyllabus(card: SubjectCard) {
    this.syllabusCard.set(card);
    this.syllabusUnits.set([]);
    this.syllabusMats.set([]);
    this.syllabusOpen.set(true);
    this.syllabusLoading.set(true);

    forkJoin([
      this.sylSvc.getUnits(card.allocation.id).pipe(catchError(() => of({ success:true, data:[] }))),
      this.sylSvc.getMaterials(card.allocation.id).pipe(catchError(() => of({ success:true, data:[] }))),
    ]).pipe(takeUntilDestroyed(this.dr)).subscribe(([u, m]) => {
      this.syllabusUnits.set((u as any).data ?? []);
      this.syllabusMats.set((m as any).data ?? []);
      this.syllabusLoading.set(false);
    });
  }

  closeSyllabus() { this.syllabusOpen.set(false); this.syllabusCard.set(null); }

  toggleUnit(unit: SyllabusUnit) {
    this.sylSvc.toggleUnit(unit.id).pipe(
      takeUntilDestroyed(this.dr), catchError(e => { this.showToast('Failed to toggle unit.'); return of(null); })
    ).subscribe(res => {
      if (!res) return;
      this.syllabusUnits.update(list =>
        list.map(u => u.id === unit.id ? { ...u, is_completed: u.is_completed ? 0 : 1 } as SyllabusUnit : u)
      );
      // Refresh summary on card
      const card = this.syllabusCard();
      if (card) {
        this.sylSvc.getSummary(card.allocation.id).pipe(catchError(() => of(null)))
          .subscribe(s => {
            if (!s) return;
            this.cards.update(list => list.map(c =>
              c.allocation.id === card.allocation.id ? { ...c, summary: (s as any).data } : c
            ));
            this.syllabusCard.update(c => c ? { ...c, summary: (s as any).data } : c);
          });
      }
    });
  }

  /* ── Add Material ── */
  addMaterial() {
    const name = this.newMaterialName().trim();
    if (!name) return;
    const card = this.syllabusCard();
    if (!card) return;
    this.addingMaterial.set(true);
    this.sylSvc.addMaterial(card.allocation.id, {
      filename: name,
      material_type: this.newMaterialType(),
      unit_id: this.newMaterialUnit() || null,
    }).pipe(switchMap(res => { const file=this.materialFile(); return file ? this.sylSvc.uploadMaterial(res.data.id,file).pipe(map(() => res),catchError(() => { this.showToast('Material created, but the file upload failed. Remove it and try again.'); return of(res); })) : of(res); }), takeUntilDestroyed(this.dr), catchError(e => {
      this.showToast(e?.error?.message || 'Failed to add material.');
      this.addingMaterial.set(false);
      return of(null);
    })).subscribe(res => {
      this.addingMaterial.set(false);
      if (!res) return;
      this.syllabusMats.update(list => [(res as any).data, ...list]);
      this.newMaterialName.set('');
      this.newMaterialUnit.set(null);
      this.materialFile.set(null);
    });
  }

  removeMaterial(mat: StudyMaterial) {
    this.sylSvc.removeMaterial(mat.id).pipe(
      takeUntilDestroyed(this.dr), catchError(() => { this.showToast('Failed to remove material.'); return of(null); })
    ).subscribe(res => {
      if (res) this.syllabusMats.update(list => list.filter(m => m.id !== mat.id));
    });
  }

  /* ── Add Unit popup ── */
  openAddUnit(card: SubjectCard) {
    this.addUnitAllocId.set(card.allocation.id);
    this.addUnitAllocLabel.set(`${card.allocation.subject_code} — ${card.allocation.subject_name}`);
    this.addUnitTitle.set('');
    this.addUnitHours.set(0);
    this.addUnitOutcomeId.set(null);
    this.addUnitMaterial.set('');
    this.addUnitError.set('');
    this.addUnitOutcomes.set(card.outcomes);
    this.addUnitOpen.set(true);
  }

  openAddUnitGlobal() {
    // Opens with first card as default
    const first = this.cards()[0];
    if (first) this.openAddUnit(first);
  }

  closeAddUnit() { this.addUnitOpen.set(false); }

  submitAddUnit() {
    const title = this.addUnitTitle().trim();
    if (!title) { this.addUnitError.set('Unit title is required.'); return; }
    const allocId = this.addUnitAllocId();
    if (!allocId) return;
    this.addingUnit.set(true);
    this.addUnitError.set('');

    this.sylSvc.addUnit(allocId, {
      title,
      lecture_hours: this.addUnitHours(),
      course_outcome_id: this.addUnitOutcomeId() || null,
    }).pipe(
      takeUntilDestroyed(this.dr),
      catchError(e => {
        this.addUnitError.set(e?.error?.message || 'Failed to add unit.');
        this.addingUnit.set(false);
        return of(null);
      })
    ).subscribe(res => {
      this.addingUnit.set(false);
      if (!res) return;
      this.closeAddUnit();
      // Optionally open syllabus for that card
      const card = this.cards().find(c => c.allocation.id === allocId);
      if (card) this.openSyllabus(card);
      this.showToast('Unit added successfully.');
      // Refresh summary
      this.sylSvc.getSummary(allocId).pipe(catchError(() => of(null)))
        .subscribe(s => {
          if (!s) return;
          this.cards.update(list => list.map(c =>
            c.allocation.id === allocId ? { ...c, summary: (s as any).data } : c
          ));
        });
    });
  }

  /* ── Helpers ── */
  formatPct(v: number | null): string { return v !== null ? `${v.toFixed(1)}%` : '—'; }
  pctClass(v: number | null): string {
    if (v === null) return '';
    return v >= 85 ? 'ms-pct--green' : v >= 75 ? 'ms-pct--yellow' : 'ms-pct--red';
  }
  progressColor(pct: number): string {
    return pct >= 75 ? '#7c3aed' : pct >= 40 ? '#f59e0b' : '#ef4444';
  }

  prevPage() { if (this.trackerPage() > 1) this.trackerPage.update(p => p - 1); }
  nextPage() { if (this.trackerPage() < this.trackerTotalPages()) this.trackerPage.update(p => p + 1); }
  pageRange(): number[] {
    const total = this.trackerTotalPages(), cur = this.trackerPage(), pages: number[] = [];
    for (let i = Math.max(1, cur - 2); i <= Math.min(total, cur + 2); i++) pages.push(i);
    return pages;
  }

  showToast(msg: string) {
    this.toastMsg.set(msg);
    setTimeout(() => { if (this.toastMsg() === msg) this.toastMsg.set(''); }, 4000);
  }

  exportCSV() {
    const rows = this.filteredCards();
    const header = 'Code,Subject,Course,Semester,Section,Batch,Attendance%,Syllabus%,Units Done';
    const lines = rows.map(c => [
      c.allocation.subject_code, c.allocation.subject_name,
      c.allocation.course_name, c.allocation.semester_name,
      c.allocation.section_name, c.allocation.batch_name ?? '',
      this.formatPct(c.attendancePct), `${c.summary.completion_pct}%`,
      `${c.summary.completed_units}/${c.summary.total_units}`
    ].join(','));
    const blob = new Blob([header + '\n' + lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'my-subjects.csv';
    a.click();
  }

  /* ── Add unit from syllabus popup ── */
  openAddUnitFromSyllabus() {
    const card = this.syllabusCard();
    if (card) this.openAddUnit(card);
  }

  get syllabusCompletedCount() {
    return this.syllabusUnits().filter(u => u.is_completed).length;
  }

  get syllabusTotalHours() {
    return this.syllabusUnits().reduce((s, u) => s + u.lecture_hours, 0);
  }

  get syllabusCompletedHours() {
    return this.syllabusUnits().filter(u => u.is_completed).reduce((s, u) => s + u.lecture_hours, 0);
  }

  get syllabusComputedPct() {
    const t = this.syllabusUnits().length;
    if (!t) return this.syllabusCard()?.summary.completion_pct ?? 0;
    return Math.round((this.syllabusUnits().filter(u => u.is_completed).length / t) * 100);
  }

  setMaterialType(v: string) {
    const allowed = ['course_note','lecture_note','reference','assignment'] as const;
    if ((allowed as readonly string[]).includes(v)) this.newMaterialType.set(v as typeof allowed[number]);
  }
}
