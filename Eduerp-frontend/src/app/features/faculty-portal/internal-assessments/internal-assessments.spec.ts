import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { FacultyAssessment, FacultyAssessmentOverview, FacultyAssessmentService } from '../../../core/services/faculty-assessment.service';
import { InternalAssessmentService } from '../../../core/services/internal-assessment.service';
import { toIso } from '../my-timetable/my-timetable';
import { FacultyInternalAssessments } from './internal-assessments';

const today = toIso(new Date());
const month = today.slice(0, 7);
const day = (n: number) => `${month}-${String(n).padStart(2, '0')}`;

const comp = (over: Partial<FacultyAssessment> = {}): FacultyAssessment => ({
  id: 1, config_id: 3, allocation_id: 11, name: 'Quiz 1', component_type: 'quiz', max_marks: 20, weightage: 10, passing_marks: 8, sequence: 1, scheduled_date: day(2),
  status: 'marks_pending', submission_status: 'draft', config_status: 'draft', roster_size: 3, entered: 0, pending: 3, subject_code: 'CS301', subject_name: 'Data Structures',
  section_name: 'A', batch_name: null, class_label: 'A', can_edit_structure: true, ...over,
});
const subject = { allocation_id: 11, subject_code: 'CS301', subject_name: 'Data Structures', course_name: 'BTech', semester_id: 5, semester_name: 'Semester 5', section_name: 'A',
  batch_name: null, academic_year_id: 2, academic_year_name: '2026-2027', academic_year_current: true };

function overview(over: Partial<FacultyAssessmentOverview> = {}): FacultyAssessmentOverview {
  const components = over.components ?? [comp()];
  return {
    capabilities: { dated: true }, today, subjects: [subject], configs: [{ id: 3, allocation_id: 11, academic_year_id: 2, title: 'CS301 Internal Assessment', status: 'draft', weightage_used: 40, mine: true }],
    components, summary: { total: components.length, scheduled: 1, in_progress: 2, marks_pending: 3, submitted: 4, rejected: 0 }, ...over,
  };
}
const roster = [
  { studentId: 1, enrollmentNumber: 'CS301001', studentName: 'Aarav', markId: null, marksObtained: null, status: null, remarks: null, approvedAt: null, lockedAt: null },
  { studentId: 2, enrollmentNumber: 'CS301002', studentName: 'Diya', markId: 5, marksObtained: '18.00', status: 'present', remarks: null, approvedAt: null, lockedAt: null },
  { studentId: 3, enrollmentNumber: 'CS301003', studentName: 'Rohan', markId: null, marksObtained: null, status: null, remarks: null, approvedAt: null, lockedAt: null },
];

function setup(o: { data?: FacultyAssessmentOverview; fail?: HttpErrorResponse; submission?: string; history?: unknown[] } = {}) {
  TestBed.resetTestingModule();
  const head = { overview: vi.fn((_q?: unknown) => (o.fail ? throwError(() => o.fail) : of(o.data ?? overview()))) };
  const api = {
    getRoster: vi.fn((_id: number) => of({ success: true, data: roster })),
    getSubmission: vi.fn((_id: number) => of({ success: true, data: { status: o.submission ?? 'draft', submission: null, history: o.history ?? [] } })),
    enterMarks: vi.fn((_id: number, _marks: unknown) => of({ success: true, data: [] })),
    submitMarks: vi.fn((_id: number) => of({ success: true })),
    createConfig: vi.fn((_b: unknown) => of({ success: true, data: { id: 9 } })),
    addComponent: vi.fn((_id: number, _b: unknown) => of({ success: true, data: { id: 70 } })),
    updateComponent: vi.fn((_id: number, _b: unknown) => of({ success: true })),
  };
  TestBed.configureTestingModule({ imports: [FacultyInternalAssessments], providers: [{ provide: FacultyAssessmentService, useValue: head }, { provide: InternalAssessmentService, useValue: api }] });
  const fixture = TestBed.createComponent(FacultyInternalAssessments);
  fixture.detectChanges();
  fixture.detectChanges();
  return { fixture, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement, head, api };
}
const text = (el: Element) => el.textContent ?? '';

describe('Faculty Internal Assessments', () => {
  it('shows the four indicators exactly as the API reports them', () => {
    const { el } = setup();
    const cards = [...el.querySelectorAll('.ia-kpi')].map(k => text(k));
    expect(cards.length).toBe(4);
    expect(cards[0]).toContain('Scheduled'); expect(cards[0]).toContain('1');
    expect(cards[1]).toContain('In Progress'); expect(cards[1]).toContain('2');
    expect(cards[2]).toContain('Marks Pending'); expect(cards[2]).toContain('3');
    expect(cards[3]).toContain('Submitted'); expect(cards[3]).toContain('4');
  });

  it('asks the server for the chosen class only, never sending a faculty id', () => {
    const { c, head } = setup();
    c.onClass('11');
    expect(head.overview).toHaveBeenLastCalledWith({ academic_year_id: 2, allocation_id: 11 });
    for (const call of head.overview.mock.calls) expect(JSON.stringify(call)).not.toContain('faculty');
  });

  it('lists the month\'s dated assessments in the schedule and says when dates are unavailable', () => {
    const { el } = setup({ data: overview({ components: [comp({ id: 1, scheduled_date: day(2) }), comp({ id: 2, name: 'Viva', scheduled_date: null })] }) });
    expect(el.querySelectorAll('.ia-strip .day').length).toBe(1);
    const noDates = setup({ data: overview({ capabilities: { dated: false }, components: [comp({ scheduled_date: null, status: 'scheduled' })] }) });
    expect(text(noDates.el)).toContain('Assessment dates are not available yet');
    expect(noDates.el.querySelectorAll('.ia-strip .day').length).toBe(0);
  });

  it('loads the roster and the submission state of the selected assessment, and fills known marks', () => {
    const { c, api } = setup();
    expect(api.getRoster).toHaveBeenCalledWith(1);
    expect(api.getSubmission).toHaveBeenCalledWith(1);
    expect(c.rows().map(r => r.value)).toEqual(['', '18', '']);
    expect(c.rows()[0].status).toBe('present');
  });

  it('flags marks above the maximum or not numeric, and refuses to save them', () => {
    const { c, api } = setup();
    c.setValue(0, '25');
    c.setValue(2, 'abc');
    expect(c.invalidCount()).toBe(2);
    c.saveDraft();
    expect(api.enterMarks).not.toHaveBeenCalled();
    expect(c.marksMessage()).toContain('Fix the 2');
  });

  it('saves only the rows that were filled, clears marks for absent students, and marks the draft as saved', () => {
    const { c, api } = setup();
    c.setValue(0, '17.5');
    c.setStatus(2, 'absent');
    c.saveDraft();
    const [id, marks] = api.enterMarks.mock.calls[0] as [number, { studentId: number; status: string; marksObtained: number | null }[]];
    expect(id).toBe(1);
    expect(marks).toEqual([
      { studentId: 1, status: 'present', marksObtained: 17.5 },
      { studentId: 2, status: 'present', marksObtained: 18 },
      { studentId: 3, status: 'absent', marksObtained: null },
    ]);
    expect(c.dirty()).toBe(false);
  });

  it('will not submit while any student has no mark, and asks for confirmation before submitting', () => {
    const { c, api } = setup();
    c.askSubmit();
    expect(c.confirmSubmit()).toBe(false);
    expect(c.marksMessage()).toContain('2 student(s) have no mark');
    c.setValue(0, '15'); c.setStatus(2, 'exempted');
    c.askSubmit();
    expect(c.confirmSubmit()).toBe(true);
    expect(api.submitMarks).not.toHaveBeenCalled();
    c.submit();
    expect(api.enterMarks).toHaveBeenCalled();
    expect(api.submitMarks).toHaveBeenCalledWith(1);
  });

  it('makes submitted and approved marks read-only and explains why', () => {
    const { c, el } = setup({ data: overview({ components: [comp({ status: 'submitted', submission_status: 'submitted' })] }), submission: 'submitted' });
    expect(c.readOnly()).toBe(true);
    expect(text(el)).toContain('waiting for the administration');
    expect(el.querySelector('.ia-actions')).toBeNull();
    const approved = setup({ data: overview({ components: [comp({ status: 'approved', submission_status: 'approved' })] }), submission: 'approved' });
    expect(text(approved.el)).toContain('approved and locked');
  });

  it('shows the administration\'s reason when marks were sent back', () => {
    const { c } = setup({ data: overview({ components: [comp({ status: 'rejected', submission_status: 'rejected' })] }), submission: 'rejected', history: [{ id: 1, action: 'rejected', reason: 'Recheck Diya', created_at: '', actor: 'Admin' }] });
    expect(c.readOnly()).toBe(false);
    expect(c.rejection()).toBe('Recheck Diya');
  });

  it('creates the assessment set first when the class has none, then adds the assessment with the next sequence', () => {
    const { c, api } = setup({ data: overview({ configs: [] }) });
    c.openCreate();
    c.form.patchValue({ allocation_id: 11, name: 'Quiz 2', max_marks: 20, weightage: 10, scheduled_date: day(16) });
    c.saveAssessment();
    expect(api.createConfig).toHaveBeenCalledWith({ subject_allocation_id: 11, academic_year_id: 2, title: 'CS301 Internal Assessment' });
    expect(api.addComponent).toHaveBeenCalledWith(9, expect.objectContaining({ name: 'Quiz 2', sequence: 2, scheduled_date: day(16) }));
  });

  it('uses the existing assessment set, limits weightage to what is left, and blocks sets created by the administration', () => {
    const { c, api } = setup();
    c.openCreate();
    c.form.patchValue({ allocation_id: 11, name: 'Quiz 2', weightage: 70 });
    expect(c.remainingWeight()).toBe(60);
    c.saveAssessment();
    expect(c.formError()).toContain('Only 60%');
    expect(api.addComponent).not.toHaveBeenCalled();
    const blocked = setup({ data: overview({ configs: [{ id: 3, allocation_id: 11, academic_year_id: 2, title: 'x', status: 'draft', weightage_used: 0, mine: false }] }) });
    blocked.c.openCreate();
    blocked.c.form.patchValue({ allocation_id: 11, name: 'Quiz 2' });
    expect(blocked.c.formBlock()).toContain('created by the administration');
    blocked.c.saveAssessment();
    expect(blocked.api.addComponent).not.toHaveBeenCalled();
  });

  it('offers edit only where the server says the structure can still change', () => {
    const { el } = setup({ data: overview({ components: [comp({ id: 1, can_edit_structure: true }), comp({ id: 2, name: 'Locked', can_edit_structure: false })] }) });
    const rows = [...el.querySelectorAll('.ia-table tbody tr')].slice(0, 2);
    expect(rows[0].querySelector('[aria-label="Edit assessment"]')).not.toBeNull();
    expect(rows[1].querySelector('[aria-label="Edit assessment"]')).toBeNull();
  });

  it('shows an empty state with no allocations, and a retry for errors', () => {
    const empty = setup({ data: overview({ subjects: [], components: [], configs: [] }) });
    expect(text(empty.el)).toContain('No teaching allocations yet');
    const failed = setup({ fail: new HttpErrorResponse({ status: 403 }) });
    expect(text(failed.el)).toContain('do not have permission');
    failed.c.load();
    expect(failed.head.overview).toHaveBeenCalledTimes(2);
  });
});
