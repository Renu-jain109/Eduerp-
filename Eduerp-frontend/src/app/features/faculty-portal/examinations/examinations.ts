import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, debounceTime } from 'rxjs';

import {
  Difficulty, ExamDuty, ExamScheduleRow, ExamSubject, ExamSummary, FacultyExaminationsService, PaperDetail, PaperStatus, PaperTarget,
  Paged, Question, QuestionInput, QuestionPaper, QuestionType, SyllabusUnit,
} from '../../../core/services/faculty-examinations.service';

export type ExamTab = 'schedule' | 'bank' | 'papers' | 'duties';
type Load = 'idle' | 'loading' | 'ready' | 'error' | 'setup' | 'forbidden';
interface Slot { question: Question; section_label: string }

export const TYPE_LABEL: Record<QuestionType, string> = {
  mcq: 'Multiple choice', true_false: 'True / False', short_answer: 'Short answer', long_answer: 'Long answer', practical: 'Practical / Programming',
};
const EXAM_TYPE_LABEL: Record<string, string> = { mid_semester: 'Mid Term', end_semester: 'End Sem', practical: 'Practical', supplementary: 'Supplementary' };
const PAPER_LABEL: Record<PaperStatus, string> = {
  draft: 'Draft', submitted: 'Submitted', under_review: 'Under review', changes_requested: 'Changes requested', approved: 'Approved', archived: 'Archived',
};

/** Faculty > Teaching & Assessment > Examinations. No marks entry or grading here (Results & Grades owns that). */
@Component({
  selector: 'app-faculty-examinations',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './examinations.html',
  styleUrl: './examinations.css',
})
export class FacultyExaminations implements OnInit {
  private readonly svc = inject(FacultyExaminationsService);
  private readonly dr = inject(DestroyRef);
  private readonly qSearch$ = new Subject<void>();

  readonly tabs: { id: ExamTab; label: string; icon: string }[] = [
    { id: 'schedule', label: 'Exam Schedule', icon: 'event_note' },
    { id: 'bank', label: 'Question Bank', icon: 'stacks' },
    { id: 'papers', label: 'Question Papers', icon: 'description' },
    { id: 'duties', label: 'My Exam Duties', icon: 'badge' },
  ];
  readonly typeLabel = TYPE_LABEL;
  readonly types = Object.keys(TYPE_LABEL) as QuestionType[];
  readonly tab = signal<ExamTab>('schedule');
  readonly toast = signal('');

  // shared
  readonly summary = signal<ExamSummary | null>(null);
  readonly summaryState = signal<Load>('loading');
  readonly subjects = signal<ExamSubject[]>([]);
  readonly setupPending = computed(() => !!this.summary()?.setup_pending);

  // schedule
  readonly sched = signal<Paged<ExamScheduleRow> | null>(null);
  readonly schedState = signal<Load>('idle');
  sf = { academic_year_id: '' as number | '', semester_id: '' as number | '', course_subject_id: '' as number | '', exam_type: '', search: '', page: 1 };
  readonly selectedExam = signal<ExamScheduleRow | null>(null);
  readonly upcoming = signal<ExamScheduleRow[]>([]);

  // bank
  readonly bank = signal<Paged<Question> | null>(null);
  readonly bankState = signal<Load>('idle');
  bf = { course_subject_id: '' as number | '', unit_id: '' as number | '', question_type: '', difficulty: '', status: '', search: '', page: 1 };
  readonly bankUnits = signal<SyllabusUnit[]>([]);
  readonly preview = signal<Question | null>(null);

  // question form
  readonly qOpen = signal(false);
  readonly qEditId = signal<number | null>(null);
  readonly qSaving = signal(false);
  readonly qError = signal('');
  readonly formUnits = signal<SyllabusUnit[]>([]);
  qf = this.blankQuestion();

  // papers
  readonly papers = signal<QuestionPaper[]>([]);
  readonly papersState = signal<Load>('idle');
  readonly targets = signal<PaperTarget[]>([]);
  readonly newOpen = signal(false);
  readonly newError = signal('');
  nf = { schedule_id: '' as number | '', title: '', instructions: '' };
  readonly openTargets = computed(() => this.targets().filter(t => !t.paper));

  // builder
  readonly paper = signal<PaperDetail | null>(null);
  readonly step = signal<1 | 2 | 3 | 4>(1);
  readonly slots = signal<Slot[]>([]);
  readonly pool = signal<Question[]>([]);
  readonly builderBusy = signal(false);
  readonly builderError = signal('');
  readonly builderIssues = signal<string[]>([]);
  pf = { unit_id: '' as number | '', question_type: '', difficulty: '', search: '' };
  sectionDraft = 'Section A';
  readonly slotMarks = computed(() => this.slots().reduce((n, s) => n + s.question.marks, 0));
  readonly dirty = signal(false);
  readonly showKeys = signal(false);

  // duties
  readonly duties = signal<ExamDuty[]>([]);
  readonly dutiesState = signal<Load>('idle');

  readonly years = computed(() => {
    const m = new Map<number, string>();
    for (const s of this.subjects()) for (const y of s.academic_years) m.set(y.id, y.name);
    return [...m.entries()].map(([id, name]) => ({ id, name }));
  });
  readonly semesters = computed(() => {
    const m = new Map<number, string>();
    for (const s of this.subjects()) m.set(s.semester_id, `${s.course_name} · ${s.semester_name}`);
    return [...m.entries()].map(([id, name]) => ({ id, name }));
  });
  readonly paperCounts = computed(() => {
    const s = this.summary()?.papers_by_status;
    if (!s) return null;
    return { draft: (s.draft ?? 0) + (s.changes_requested ?? 0), review: (s.submitted ?? 0) + (s.under_review ?? 0), approved: s.approved ?? 0 };
  });

  ngOnInit(): void {
    this.qSearch$.pipe(debounceTime(300), takeUntilDestroyed(this.dr)).subscribe(() => { this.bf.page = 1; this.loadBank(); });
    this.loadSummary();
    this.svc.subjects().pipe(takeUntilDestroyed(this.dr)).subscribe({ next: s => this.subjects.set(s), error: () => this.subjects.set([]) });
    this.svc.schedule({ limit: 100 }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => { const t = this.todayStr(); this.upcoming.set(r.data.filter(x => x.exam_date >= t && x.exam_status !== 'cancelled').slice(0, 3)); },
      error: () => this.upcoming.set([]),
    });
    this.loadSchedule();
  }

  private todayStr(): string { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  private errState(e: HttpErrorResponse): Load { return e.status === 503 ? 'setup' : e.status === 401 || e.status === 403 ? 'forbidden' : 'error'; }
  msg(e: HttpErrorResponse, fallback: string): string { return e?.error?.message || fallback; }
  flash(m: string): void { this.toast.set(m); setTimeout(() => { if (this.toast() === m) this.toast.set(''); }, 3500); }

  setTab(t: ExamTab): void {
    this.tab.set(t);
    if (t === 'schedule' && this.schedState() === 'idle') this.loadSchedule();
    if (t === 'bank' && this.bankState() === 'idle') this.loadBank();
    if (t === 'papers' && this.papersState() === 'idle') this.loadPapers();
    if (t === 'duties' && this.dutiesState() === 'idle') this.loadDuties();
  }

  loadSummary(): void {
    this.summaryState.set('loading');
    this.svc.summary().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: s => { this.summary.set(s); this.summaryState.set('ready'); },
      error: (e: HttpErrorResponse) => this.summaryState.set(this.errState(e)),
    });
  }

  // ----- schedule -----
  loadSchedule(): void {
    this.schedState.set('loading');
    this.svc.schedule({ ...this.sf, limit: 10 }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => { this.sched.set(r); this.schedState.set('ready'); },
      error: (e: HttpErrorResponse) => this.schedState.set(this.errState(e)),
    });
  }
  schedFilter(): void { this.sf.page = 1; this.loadSchedule(); }
  schedPage(p: number): void { const t = this.sched()?.pagination.totalPages ?? 1; if (p < 1 || p > t) return; this.sf.page = p; this.loadSchedule(); }
  examType(t: string): string { return EXAM_TYPE_LABEL[t] ?? t; }
  examStatus(r: ExamScheduleRow): string {
    if (r.exam_status === 'cancelled') return 'Cancelled';
    if (r.exam_status === 'published') return 'Results published';
    if (r.exam_status === 'completed' || r.exam_date < this.todayStr()) return 'Completed';
    return r.exam_status === 'ongoing' ? 'Ongoing' : 'Scheduled';
  }

  // ----- question bank -----
  loadBank(): void {
    this.bankState.set('loading');
    this.svc.questions({ ...this.bf, limit: 10 }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => { this.bank.set(r); this.bankState.set('ready'); },
      error: (e: HttpErrorResponse) => this.bankState.set(this.errState(e)),
    });
  }
  bankSearch(): void { this.qSearch$.next(); }
  bankFilter(): void { this.bf.page = 1; this.loadBank(); }
  bankSubject(): void {
    this.bf.unit_id = ''; this.bankUnits.set([]);
    const id = Number(this.bf.course_subject_id);
    if (id) this.svc.units(id).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: u => this.bankUnits.set(u), error: () => this.bankUnits.set([]) });
    this.bankFilter();
  }
  bankPage(p: number): void { const t = this.bank()?.pagination.totalPages ?? 1; if (p < 1 || p > t) return; this.bf.page = p; this.loadBank(); }
  openPreview(q: Question): void {
    this.svc.question(q.id).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: d => this.preview.set(d), error: (e: HttpErrorResponse) => this.flash(this.msg(e, 'Could not open the question.')) });
  }

  private blankQuestion() {
    return { course_subject_id: '' as number | '', unit_id: '' as number | '', topic_id: '' as number | '', question_type: 'mcq' as QuestionType,
      question_text: '', options: ['', '', '', ''], answer_key: '' as string, guidance: '', marks: 1 as number, difficulty: 'medium' as Difficulty, status: 'draft' as 'draft' | 'ready' };
  }
  readonly topicsForForm = computed(() => this.formUnits().find(u => u.id === Number(this.qfUnit()))?.topics ?? []);
  private readonly qfUnit = signal<number | ''>('');

  openQuestion(q?: Question): void {
    this.qError.set('');
    if (q) {
      this.svc.question(q.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
        next: d => {
          this.qEditId.set(d.id);
          this.qf = { course_subject_id: d.course_subject_id, unit_id: d.unit_id ?? '', topic_id: d.topic_id ?? '', question_type: d.question_type,
            question_text: d.question_text, options: d.options?.length ? [...d.options] : ['', '', '', ''], answer_key: d.answer_key ?? '',
            guidance: d.guidance ?? '', marks: d.marks, difficulty: d.difficulty, status: d.status === 'ready' ? 'ready' : 'draft' };
          this.qfUnit.set(this.qf.unit_id); this.loadFormUnits(); this.qOpen.set(true);
        },
        error: (e: HttpErrorResponse) => this.flash(this.msg(e, 'Could not open the question.')),
      });
      return;
    }
    this.qEditId.set(null);
    this.qf = this.blankQuestion();
    const only = this.subjects().length === 1 ? this.subjects()[0].course_subject_id : '';
    this.qf.course_subject_id = Number(this.bf.course_subject_id) || only;
    this.qfUnit.set(''); this.loadFormUnits(); this.qOpen.set(true);
  }
  loadFormUnits(): void {
    this.formUnits.set([]);
    const id = Number(this.qf.course_subject_id);
    if (id) this.svc.units(id).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: u => this.formUnits.set(u), error: () => this.formUnits.set([]) });
  }
  onFormSubject(): void { this.qf.unit_id = ''; this.qf.topic_id = ''; this.qfUnit.set(''); this.loadFormUnits(); }
  onFormUnit(): void { this.qf.topic_id = ''; this.qfUnit.set(this.qf.unit_id); }
  onFormType(): void { this.qf.answer_key = ''; }
  addOption(): void { if (this.qf.options.length < 6) this.qf.options = [...this.qf.options, '']; }
  removeOption(i: number): void {
    if (this.qf.options.length <= 2) return;
    this.qf.options = this.qf.options.filter((_, j) => j !== i);
    const k = Number(this.qf.answer_key);
    if (this.qf.answer_key !== '' && (k === i || k >= this.qf.options.length)) this.qf.answer_key = '';
    else if (this.qf.answer_key !== '' && k > i) this.qf.answer_key = String(k - 1);
  }
  trackIndex = (i: number) => i;

  /** Client-side checks mirror the server rules so the faculty member sees problems before saving. */
  questionProblem(): string | null {
    const f = this.qf;
    if (!f.course_subject_id) return 'Choose a subject.';
    if (f.question_text.trim().length < 5) return 'Write the question (at least 5 characters).';
    if (!(Number(f.marks) > 0 && Number(f.marks) <= 100)) return 'Marks must be between 0.01 and 100.';
    if (f.question_type === 'mcq') {
      const opts = f.options.map(o => o.trim());
      if (opts.length < 2 || opts.some(o => !o)) return 'Fill in every option.';
      if (new Set(opts.map(o => o.toLowerCase())).size !== opts.length) return 'Options must be different.';
      if (f.answer_key === '') return 'Select the correct option.';
    }
    if (f.question_type === 'true_false' && !['true', 'false'].includes(f.answer_key)) return 'Select True or False.';
    if (!['mcq', 'true_false'].includes(f.question_type) && f.status === 'ready' && !f.answer_key.trim()) return 'Add a model answer or marking guide before marking it ready.';
    return null;
  }
  saveQuestion(): void {
    const p = this.questionProblem();
    if (p) { this.qError.set(p); return; }
    const f = this.qf;
    const body: QuestionInput = {
      course_subject_id: Number(f.course_subject_id), unit_id: f.unit_id ? Number(f.unit_id) : null, topic_id: f.topic_id ? Number(f.topic_id) : null,
      question_type: f.question_type, question_text: f.question_text.trim(), options: f.question_type === 'mcq' ? f.options.map(o => o.trim()) : null,
      answer_key: f.answer_key.trim() || null, guidance: f.guidance.trim() || null, marks: Number(f.marks), difficulty: f.difficulty, status: f.status,
    };
    this.qSaving.set(true); this.qError.set('');
    const id = this.qEditId();
    (id ? this.svc.updateQuestion(id, body) : this.svc.createQuestion(body)).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.qSaving.set(false); this.qOpen.set(false); this.flash(id ? 'Question updated.' : 'Question added.'); this.loadBank(); this.loadSummary(); if (this.paper()) this.loadPool(); },
      error: (e: HttpErrorResponse) => { this.qSaving.set(false); this.qError.set(this.msg(e, 'Could not save the question.')); },
    });
  }
  deleteQuestion(q: Question): void {
    if (!confirm('Delete this draft question?')) return;
    this.svc.deleteQuestion(q.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.flash('Question deleted.'); this.loadBank(); this.loadSummary(); },
      error: (e: HttpErrorResponse) => this.flash(this.msg(e, 'Could not delete the question.')),
    });
  }

  // ----- papers -----
  loadPapers(): void {
    this.papersState.set('loading');
    this.svc.papers().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: p => { this.papers.set(p); this.papersState.set('ready'); },
      error: (e: HttpErrorResponse) => this.papersState.set(this.errState(e)),
    });
    this.svc.targets().pipe(takeUntilDestroyed(this.dr)).subscribe({ next: t => this.targets.set(t), error: () => this.targets.set([]) });
  }
  paperLabel(s: PaperStatus): string { return PAPER_LABEL[s] ?? s; }
  openNewPaper(): void {
    this.newError.set(''); this.nf = { schedule_id: '', title: '', instructions: '' };
    if (this.papersState() === 'idle') this.loadPapers();
    this.newOpen.set(true);
  }
  readonly newTarget = computed(() => this.targets().find(t => t.schedule_id === Number(this.newScheduleId())) ?? null);
  private readonly newScheduleId = signal<number | ''>('');
  onNewTarget(): void {
    this.newScheduleId.set(this.nf.schedule_id);
    const t = this.targets().find(x => x.schedule_id === Number(this.nf.schedule_id));
    if (t && !this.nf.title) this.nf.title = `${t.exam_title} – ${t.subject_code}`;
  }
  createPaper(): void {
    if (!this.nf.schedule_id) { this.newError.set('Choose an official examination.'); return; }
    if (this.nf.title.trim().length < 3) { this.newError.set('Enter a paper title.'); return; }
    this.svc.createPaper({ schedule_id: Number(this.nf.schedule_id), title: this.nf.title.trim(), instructions: this.nf.instructions.trim() || null })
      .pipe(takeUntilDestroyed(this.dr)).subscribe({
        next: p => { this.newOpen.set(false); this.loadPapers(); this.loadSummary(); this.openBuilder(p.id, 2); },
        error: (e: HttpErrorResponse) => this.newError.set(this.msg(e, 'Could not create the paper.')),
      });
  }
  openBuilder(id: number, step: 1 | 2 | 3 | 4 = 2): void {
    this.builderError.set(''); this.builderIssues.set([]); this.showKeys.set(false);
    this.svc.paper(id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: p => {
        this.paper.set(p); this.dirty.set(false);
        this.slots.set(p.questions.map(q => ({ question: q, section_label: q.section_label || 'Section A' })));
        this.step.set(p.editable ? step : 4);
        this.pf = { unit_id: '', question_type: '', difficulty: '', search: '' };
        if (p.editable) this.loadPool();
      },
      error: (e: HttpErrorResponse) => this.flash(this.msg(e, 'Could not open the paper.')),
    });
  }
  closeBuilder(): void {
    if (this.dirty() && !confirm('Discard unsaved changes to this paper?')) return;
    this.paper.set(null); this.loadPapers(); this.loadSummary();
  }
  loadPool(): void {
    const p = this.paper(); if (!p) return;
    this.svc.questions({ course_subject_id: p.course_subject_id, ...this.pf, limit: 100 }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => this.pool.set(r.data.filter(q => q.status !== 'archived')), error: () => this.pool.set([]),
    });
  }
  inPaper(q: Question): boolean { return this.slots().some(s => s.question.id === q.id); }
  addToPaper(q: Question): void {
    if (this.inPaper(q)) return;
    this.slots.set([...this.slots(), { question: q, section_label: this.sectionDraft.trim() || 'Section A' }]); this.dirty.set(true);
  }
  removeSlot(i: number): void { this.slots.set(this.slots().filter((_, j) => j !== i)); this.dirty.set(true); }
  moveSlot(i: number, d: -1 | 1): void {
    const s = [...this.slots()]; const j = i + d; if (j < 0 || j >= s.length) return;
    [s[i], s[j]] = [s[j], s[i]]; this.slots.set(s); this.dirty.set(true);
  }
  setSection(i: number, v: string): void { const s = [...this.slots()]; s[i] = { ...s[i], section_label: v }; this.slots.set(s); this.dirty.set(true); }
  sectionsOf(): { label: string; items: { slot: Slot; index: number }[]; marks: number }[] {
    const out: { label: string; items: { slot: Slot; index: number }[]; marks: number }[] = [];
    this.slots().forEach((slot, index) => {
      let g = out.find(x => x.label === slot.section_label);
      if (!g) { g = { label: slot.section_label, items: [], marks: 0 }; out.push(g); }
      g.items.push({ slot, index }); g.marks += slot.question.marks;
    });
    return out;
  }
  /** Same rules the server enforces on submit, shown live. */
  localIssues(): string[] {
    const p = this.paper(); if (!p) return [];
    const out: string[] = [];
    if (!this.slots().length) out.push('Add at least one question.');
    if (Math.round(this.slotMarks() * 100) !== Math.round(p.max_marks * 100)) out.push(`Total marks are ${this.slotMarks()}; the official maximum is ${p.max_marks}.`);
    if (this.slots().some(s => !['ready', 'locked'].includes(s.question.status))) out.push('Mark every question as ready before submitting.');
    if (this.slots().some(s => !s.section_label.trim())) out.push('Every question needs a section.');
    return out;
  }
  saveDraft(next?: () => void): void {
    const p = this.paper(); if (!p) return;
    this.builderBusy.set(true); this.builderError.set('');
    this.svc.updatePaper(p.id, { title: p.title, instructions: p.instructions, questions: this.slots().map(s => ({ question_id: s.question.id, section_label: s.section_label.trim() || 'Section A' })) })
      .pipe(takeUntilDestroyed(this.dr)).subscribe({
        next: d => { this.builderBusy.set(false); this.paper.set(d); this.dirty.set(false); this.flash('Draft saved.'); next?.(); },
        error: (e: HttpErrorResponse) => { this.builderBusy.set(false); this.builderError.set(this.msg(e, 'Could not save the draft.')); },
      });
  }
  goStep(s: 1 | 2 | 3 | 4): void {
    if (!this.paper()?.editable && s !== 4) return;
    if (s >= 3 && this.dirty()) { this.saveDraft(() => this.step.set(s)); return; }
    this.step.set(s);
  }
  submit(): void {
    const p = this.paper(); if (!p) return;
    if (this.localIssues().length) { this.builderIssues.set(this.localIssues()); this.step.set(3); return; }
    if (!confirm('Submit this paper for review? You cannot edit it unless the exam cell returns it.')) return;
    const go = () => this.svc.submitPaper(p.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.builderBusy.set(false); this.paper.set(d); this.step.set(4); this.flash('Paper submitted for review.'); },
      error: (e: HttpErrorResponse) => { this.builderBusy.set(false); this.builderIssues.set(e.error?.issues ?? []); this.builderError.set(this.msg(e, 'Could not submit the paper.')); },
    });
    this.builderBusy.set(true);
    if (this.dirty()) this.saveDraft(go); else go();
  }
  deletePaper(p: QuestionPaper): void {
    if (!confirm(`Delete draft "${p.title}"?`)) return;
    this.svc.deletePaper(p.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.flash('Draft deleted.'); this.loadPapers(); this.loadSummary(); },
      error: (e: HttpErrorResponse) => this.flash(this.msg(e, 'Could not delete the draft.')),
    });
  }
  printPaper(): void { window.print(); }
  optionLetter(i: number): string { return String.fromCharCode(65 + i); }

  // ----- duties -----
  loadDuties(): void {
    this.dutiesState.set('loading');
    this.svc.duties().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.duties.set(d); this.dutiesState.set('ready'); },
      error: (e: HttpErrorResponse) => this.dutiesState.set(this.errState(e)),
    });
  }
  dutyStatus(d: ExamDuty): string {
    const map: Record<string, string> = { upcoming: 'Upcoming', past: 'Completed', cancelled: 'Cancelled', not_started: 'Not started', closed: 'Closed', unavailable: 'Not set up' };
    return map[d.status] ?? this.paperLabel(d.status as PaperStatus);
  }
  openDutyPaper(d: ExamDuty): void {
    this.tab.set('papers'); if (this.papersState() === 'idle') this.loadPapers();
    if (d.paper_id) this.openBuilder(d.paper_id); else { this.openNewPaper(); this.nf.schedule_id = d.schedule_id; this.onNewTarget(); }
  }
}
