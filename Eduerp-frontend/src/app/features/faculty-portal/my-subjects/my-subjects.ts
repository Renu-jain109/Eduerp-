import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap } from 'rxjs';

import { DashboardService } from '../../../core/services/dashboard.service';
import { SyllabusService, StudyMaterial } from '../../../core/services/syllabus.service';
import {
  FacultyTeachingService, LectureLog, LessonPlan, OutcomeRow, ProgressReport, SubjectOverview,
  TeachingProgress, TeachingSubject, TeachingUnit,
} from '../../../core/services/faculty-teaching.service';

export type Section = 'syllabus' | 'planner' | 'copo' | 'resources' | 'history' | 'report';
export type SyllabusView = 'units' | 'topics' | 'resources';
type Modal = 'plan' | 'lecture' | 'material' | null;

const SUBJECT_ICONS: Record<string, string> = { theory: 'book', practical: 'flask', theory_practical: 'layers' };

@Component({
  selector: 'app-my-subjects',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './my-subjects.html',
  styleUrl: './my-subjects.css',
})
export class MySubjects implements OnInit {
  private readonly dash = inject(DashboardService);
  private readonly teaching = inject(FacultyTeachingService);
  private readonly syllabus = inject(SyllabusService);
  private readonly dr = inject(DestroyRef);

  readonly sections: { id: Section; label: string }[] = [
    { id: 'syllabus', label: 'Syllabus Overview' }, { id: 'planner', label: 'Lesson Planner' },
    { id: 'copo', label: 'CO-PO Mapping' }, { id: 'resources', label: 'Study Resources' },
    { id: 'history', label: 'Lecture History' }, { id: 'report', label: 'Progress Report' },
  ];

  /* filters + data */
  readonly years = signal<{ id: number; name: string }[]>([]);
  readonly yearId = signal('');
  readonly semesterId = signal('');
  readonly loading = signal(true);
  readonly error = signal('');
  readonly subjects = signal<TeachingSubject[]>([]);
  readonly progress = signal<TeachingProgress | null>(null);
  readonly selectedId = signal<number | null>(null);
  readonly section = signal<Section>('syllabus');
  readonly view = signal<SyllabusView>('units');

  readonly overview = signal<SubjectOverview | null>(null);
  readonly plans = signal<LessonPlan[]>([]);
  readonly lectures = signal<LectureLog[]>([]);
  readonly outcomes = signal<OutcomeRow[]>([]);
  readonly materials = signal<StudyMaterial[]>([]);
  readonly report = signal<ProgressReport | null>(null);
  readonly panelLoading = signal(false);
  readonly expanded = signal<Set<number>>(new Set());

  /* modal + forms */
  readonly modal = signal<Modal>(null);
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly toast = signal('');
  planForm = { title: '', planned_date: '', unit_id: null as number | null, topic_id: null as number | null, objectives: '', planned_minutes: 60 };
  lectureForm = { lesson_plan_id: null as number | null, lecture_date: '', unit_id: null as number | null, topic_id: null as number | null, duration_minutes: 60, summary: '', complete_topic: false };
  materialForm = { name: '', type: 'course_note', unit_id: null as number | null, file: null as File | null };
  newTopic: Record<number, string> = {};

  /* derived */
  readonly semesters = computed(() => {
    const seen = new Map<number, string>();
    this.subjects().forEach(s => seen.set(s.semester_id, s.semester_name));
    return [...seen].map(([id, name]) => ({ id, name }));
  });
  readonly visibleSubjects = computed(() => {
    const sem = this.semesterId();
    return this.subjects().filter(s => !sem || String(s.semester_id) === sem);
  });
  readonly selected = computed(() => this.subjects().find(s => s.allocation_id === this.selectedId()) ?? null);
  readonly ring = computed(() => {
    const p = this.progress();
    if (!p || !p.total_units) return 'conic-gradient(var(--fp-line) 0 100%)';
    const a = (p.completed / p.total_units) * 100, b = a + (p.in_progress / p.total_units) * 100;
    return `conic-gradient(var(--fp-green) 0 ${a}%, var(--fp-purple) ${a}% ${b}%, var(--fp-amber) ${b}% 100%)`;
  });
  readonly completionRing = computed(() => {
    const pct = this.overview()?.summary.completion_pct ?? 0;
    return `conic-gradient(var(--fp-green) 0 ${pct}%, var(--fp-line) ${pct}% 100%)`;
  });
  readonly pendingPlans = computed(() => this.plans().filter(p => p.status === 'planned'));
  readonly timeline = computed(() => {
    const items = [
      ...this.plans().map(p => ({ kind: 'plan' as const, date: p.planned_date, title: p.title, detail: p.unit_title ?? '', status: p.status as string })),
      ...this.lectures().map(l => ({ kind: 'lecture' as const, date: l.lecture_date, title: l.topic_title || l.unit_title || 'Lecture', detail: l.summary ?? '', status: 'delivered' })),
    ];
    return items.sort((a, b) => a.date.localeCompare(b.date));
  });
  readonly selectedUnitTopics = computed(() => {
    const u = this.overview()?.units.find(x => x.id === this.planForm.unit_id);
    return u?.topics ?? [];
  });

  ngOnInit() {
    this.dash.getAcademicYears().pipe(takeUntilDestroyed(this.dr), catchError(() => of([]))).subscribe(years => {
      this.years.set(years.map(y => ({ id: y.id, name: y.name })));
      const cur = years.find(y => y.is_current === true || Number(y.is_current) === 1) ?? years[0];
      this.yearId.set(cur ? String(cur.id) : '');
      this.loadSubjects();
    });
  }

  iconFor(s: TeachingSubject) { return SUBJECT_ICONS[s.subject_type] ?? 'book'; }
  typeLabel(s: { subject_type: string }) { return s.subject_type === 'practical' ? 'Lab' : s.subject_type === 'theory_practical' ? 'Theory + Lab' : 'Theory'; }
  statusLabel(s: string) { return s === 'completed' ? 'Completed' : s === 'in_progress' ? 'In Progress' : 'Pending'; }

  loadSubjects() {
    this.loading.set(true); this.error.set('');
    this.teaching.subjects(this.yearId() || undefined).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => {
        this.subjects.set(r.subjects); this.progress.set(r.progress); this.loading.set(false);
        const keep = r.subjects.find(s => s.allocation_id === this.selectedId());
        const next = keep ?? this.visibleSubjects()[0] ?? null;
        this.selectedId.set(next?.allocation_id ?? null);
        if (next) this.loadPanel(); else this.overview.set(null);
      },
      error: e => { this.loading.set(false); this.error.set(e?.error?.message || 'Could not load your subjects.'); },
    });
  }

  onYear(id: string) { this.yearId.set(id); this.selectedId.set(null); this.loadSubjects(); }
  onSemester(id: string) {
    this.semesterId.set(id);
    const first = this.visibleSubjects()[0];
    this.selectedId.set(first?.allocation_id ?? null);
    if (first) this.loadPanel(); else this.overview.set(null);
  }
  selectSubject(s: TeachingSubject) { this.selectedId.set(s.allocation_id); this.expanded.set(new Set()); this.loadPanel(); }
  setSection(s: Section) { this.section.set(s); this.loadPanel(); }

  /** Load everything the active section needs for the selected subject. */
  loadPanel() {
    const id = this.selectedId(); if (!id) return;
    this.panelLoading.set(true);
    const done = () => this.panelLoading.set(false);
    const fail = (m: string) => (e: any) => { this.showToast(e?.error?.message || m); done(); return of(null); };
    this.teaching.overview(id).pipe(takeUntilDestroyed(this.dr), catchError(fail('Could not load the syllabus.'))).subscribe(o => { if (o) this.overview.set(o); this.afterOverview(id, done); });
  }

  private afterOverview(id: number, done: () => void) {
    const s = this.section(); const fail = (e: any) => { this.showToast(e?.error?.message || 'Could not load this section.'); done(); return of(null); };
    const v = this.view();
    if (s === 'planner') this.teaching.plans(id).pipe(catchError(fail)).subscribe(p => { if (p) this.plans.set(p); this.loadLecturesForTimeline(id, done); });
    else if (s === 'history') this.teaching.lectures(id).pipe(catchError(fail)).subscribe(l => { if (l) this.lectures.set(l); done(); });
    else if (s === 'copo') this.teaching.outcomes(id).pipe(catchError(fail)).subscribe(o => { if (o) this.outcomes.set(o); done(); });
    else if (s === 'report') this.teaching.report(id).pipe(catchError(fail)).subscribe(r => { if (r) this.report.set(r); done(); });
    else if (s === 'resources' || v === 'resources') this.syllabus.getMaterials(id).pipe(catchError(fail)).subscribe(m => { if (m) this.materials.set(m.data); done(); });
    else done();
  }
  private loadLecturesForTimeline(id: number, done: () => void) {
    this.teaching.lectures(id).pipe(catchError(() => of(null))).subscribe(l => { if (l) this.lectures.set(l); done(); });
  }
  setView(v: SyllabusView) { this.view.set(v); if (v === 'resources') this.loadPanel(); }

  /* syllabus */
  toggleExpand(u: TeachingUnit) {
    this.expanded.update(s => { const n = new Set(s); n.has(u.id) ? n.delete(u.id) : n.add(u.id); return n; });
  }
  syncMaster() {
    const id = this.selectedId(); if (!id) return;
    this.teaching.syncMaster(id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => { this.showToast(r.added ? `${r.added} unit(s) loaded from the approved syllabus.` : 'Already up to date.'); this.loadSubjects(); },
      error: e => this.showToast(e?.error?.message || 'Could not load the approved syllabus.'),
    });
  }
  toggleUnit(u: TeachingUnit) {
    this.syllabus.toggleUnit(u.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => this.loadSubjects(), error: e => this.showToast(e?.error?.message || 'Could not update the unit.'),
    });
  }
  toggleTopic(topicId: number) { this.teaching.toggleTopic(topicId).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: () => this.loadSubjects(), error: e => this.showToast(e?.error?.message || 'Could not update the topic.') }); }
  addTopic(u: TeachingUnit) {
    const title = (this.newTopic[u.id] ?? '').trim(); if (!title) return;
    this.teaching.addTopic(u.id, title).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.newTopic[u.id] = ''; this.loadSubjects(); }, error: e => this.showToast(e?.error?.message || 'Could not add the topic.'),
    });
  }
  deleteTopic(topicId: number) { this.teaching.deleteTopic(topicId).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: () => this.loadSubjects(), error: e => this.showToast(e?.error?.message || 'Could not remove the topic.') }); }

  /* modals */
  openModal(m: Exclude<Modal, null>, plan?: LessonPlan) {
    this.formError.set('');
    const today = new Date().toISOString().slice(0, 10);
    if (m === 'plan') this.planForm = { title: '', planned_date: today, unit_id: null, topic_id: null, objectives: '', planned_minutes: 60 };
    if (m === 'lecture') this.lectureForm = { lesson_plan_id: plan?.id ?? null, lecture_date: plan?.planned_date ?? today, unit_id: plan?.unit_id ?? null, topic_id: plan?.topic_id ?? null, duration_minutes: plan?.planned_minutes ?? 60, summary: '', complete_topic: false };
    if (m === 'material') this.materialForm = { name: '', type: 'course_note', unit_id: null, file: null };
    this.modal.set(m);
  }
  closeModal() { this.modal.set(null); }

  savePlan() {
    const id = this.selectedId(); const f = this.planForm;
    if (!id || !f.title.trim() || !f.planned_date) { this.formError.set('Title and date are required.'); return; }
    this.saving.set(true);
    this.teaching.createPlan(id, { title: f.title, planned_date: f.planned_date, unit_id: f.unit_id, topic_id: f.topic_id, objectives: f.objectives, planned_minutes: f.planned_minutes })
      .pipe(takeUntilDestroyed(this.dr)).subscribe({
        next: () => { this.saving.set(false); this.closeModal(); this.showToast('Lesson plan added.'); this.section.set('planner'); this.loadPanel(); },
        error: e => { this.saving.set(false); this.formError.set(e?.error?.message || 'Could not save the lesson plan.'); },
      });
  }
  saveLecture() {
    const id = this.selectedId(); const f = this.lectureForm;
    if (!id || !f.lecture_date) { this.formError.set('Lecture date is required.'); return; }
    this.saving.set(true);
    this.teaching.logLecture(id, { ...f }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.saving.set(false); this.closeModal(); this.showToast('Lecture logged.'); this.loadSubjects(); },
      error: e => { this.saving.set(false); this.formError.set(e?.error?.message || 'Could not log the lecture.'); },
    });
  }
  cancelPlan(p: LessonPlan) { this.teaching.updatePlan(p.id, { status: 'cancelled' }).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: () => this.loadPanel(), error: e => this.showToast(e?.error?.message || 'Could not cancel the plan.') }); }
  deletePlan(p: LessonPlan) { this.teaching.deletePlan(p.id).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: () => this.loadPanel(), error: e => this.showToast(e?.error?.message || 'Could not delete the plan.') }); }

  pickFile(ev: Event) {
    const file = (ev.target as HTMLInputElement).files?.[0] ?? null;
    this.materialForm.file = file;
    if (file && !this.materialForm.name.trim()) this.materialForm.name = file.name;
  }
  saveMaterial() {
    const id = this.selectedId(); const f = this.materialForm;
    if (!id || !f.name.trim()) { this.formError.set('A material name is required.'); return; }
    this.saving.set(true);
    this.syllabus.addMaterial(id, { filename: f.name, material_type: f.type, unit_id: f.unit_id }).pipe(
      switchMap(res => f.file ? this.syllabus.uploadMaterial(res.data.id, f.file).pipe(map(() => res)) : of(res)),
      takeUntilDestroyed(this.dr),
    ).subscribe({
      next: () => { this.saving.set(false); this.closeModal(); this.showToast('Material uploaded.'); this.section.set('resources'); this.loadPanel(); },
      error: e => { this.saving.set(false); this.formError.set(e?.error?.message || 'Could not upload the material.'); },
    });
  }
  removeMaterial(m: StudyMaterial) { this.syllabus.removeMaterial(m.id).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: () => this.loadPanel(), error: e => this.showToast(e?.error?.message || 'Could not remove the material.') }); }
  downloadMaterial(m: StudyMaterial) {
    this.teaching.materialBlob(m.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: blob => this.saveBlob(blob, m.filename), error: () => this.showToast('No file is attached to this material yet.'),
    });
  }

  /* quick actions */
  viewTimeline() { this.section.set('planner'); this.loadPanel(); }
  getReports() { this.section.set('report'); this.loadPanel(); }

  /* downloads: CSV of the syllabus / the progress report */
  downloadSyllabus() {
    const o = this.overview(); if (!o) return;
    const rows = o.units.map(u => [u.master_unit_no ?? '', u.title, u.lecture_hours, this.statusLabel(u.status), `${u.topics_done}/${u.topics_total}`, u.outcome_code ?? '']);
    this.saveCsv(`${o.subject.subject_code}-syllabus.csv`, ['Unit', 'Title', 'Hours', 'Status', 'Topics done', 'CO'], rows);
  }
  downloadReport() {
    const r = this.report(); if (!r) return;
    const d = r.delivery;
    const rows: (string | number)[][] = [
      ...r.units.map(u => [u.title, this.statusLabel(u.status), u.lecture_hours, `${u.topics_done}/${u.topics_total}`, u.lectures, u.materials]),
      [], ['Lectures logged', d.lectures_logged], ['Hours delivered', d.hours_delivered], ['Plans pending', d.plans_planned],
      ['Plans overdue', d.plans_overdue], ['Attendance sessions', d.attendance_sessions], ['Materials', d.materials], ['Students', d.students],
    ];
    this.saveCsv(`${r.subject.subject_code}-progress-report.csv`, ['Unit', 'Status', 'Hours', 'Topics done', 'Lectures', 'Materials'], rows);
  }
  download() {
    if (this.section() === 'report') this.downloadReport(); else this.downloadSyllabus();
  }
  private saveCsv(name: string, header: string[], rows: (string | number)[][]) {
    const esc = (v: string | number) => { const s = String(v ?? ''); return /^[=+\-@]/.test(s) ? `'${s}` : s; };
    const q = (v: string | number) => `"${esc(v).replace(/"/g, '""')}"`;
    const csv = [header, ...rows].map(r => r.map(q).join(',')).join('\n');
    this.saveBlob(new Blob([csv], { type: 'text/csv' }), name);
  }
  private saveBlob(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
  }

  showToast(msg: string) { this.toast.set(msg); setTimeout(() => { if (this.toast() === msg) this.toast.set(''); }, 4000); }
}
