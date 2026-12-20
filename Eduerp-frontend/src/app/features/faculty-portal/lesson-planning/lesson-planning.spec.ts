import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { FacultyCalendarService } from '../../../core/services/faculty-calendar.service';
import { CoverageRow, FacultyTeachingService, PlanDetail, PlanRow, TeachingSubject } from '../../../core/services/faculty-teaching.service';
import { TimetableEntry, TimetableService } from '../../../core/services/timetable.service';
import { addDays, mondayOf, toIso } from '../my-timetable/my-timetable';
import { FacultyLessonPlanning } from './lesson-planning';

const today = toIso(new Date());
const monday = mondayOf(today);
const yesterday = addDays(today, -1);

const subject = (over: Partial<TeachingSubject> = {}): TeachingSubject => ({
  allocation_id: 11, course_subject_id: 1, subject_code: 'CS301', subject_name: 'Data Structures', credits: 4, subject_type: 'theory', course_name: 'BTech',
  semester_id: 5, semester_name: 'Semester 5', section_name: 'A', batch_name: null, academic_year_id: 2, academic_year_name: '2026-2027', academic_year_current: 1,
  department_name: 'CSE', weekly_hours: 3, total_units: 4, completed_units: 1, in_progress_units: 0, pending_units: 3, completion_pct: 25, ...over,
});
const plan = (over: Partial<PlanRow> = {}): PlanRow => ({
  id: 77, allocation_id: 11, subject_code: 'CS301', subject_name: 'Data Structures', section_name: 'A', batch_name: null, class_label: 'A', semester_id: 5,
  planned_date: monday, title: 'Linked lists', objectives: 'Understand lists', planned_minutes: 60, status: 'planned', unit_id: 3, unit_title: 'Linked Lists',
  master_unit_no: 2, is_official_unit: true, topic_id: 4, topic_title: 'Singly linked', teaching_method: null, activities: null, teaching_notes: null,
  timetable_entry_id: null, material_count: 0, ...over,
});
const entry = (over: Partial<TimetableEntry> = {}): TimetableEntry => ({
  id: 5, allocation_id: 11, weekday: 2, start_time: '10:00', end_time: '11:00', room: 'A-204', session_type: 'theory', notes: null, effective_from: null, effective_to: null,
  status: 'active', publication_status: 'published', subject_id: 1, subject_name: 'Data Structures', subject_code: 'CS301', faculty_id: 3, faculty_name: 'F', course_id: 1,
  course_name: 'C', semester_id: 5, semester_name: 'Semester 5', section_id: 7, section_name: 'A', academic_year_id: 2, academic_year_name: '2026-2027', batch_id: null, batch_name: null, ...over,
});

interface Setup { plans?: PlanRow[]; subjects?: TeachingSubject[]; entries?: TimetableEntry[]; holiday?: string; fail?: HttpErrorResponse; coverage?: CoverageRow[]; extended?: boolean }
function setup(o: Setup = {}) {
  TestBed.resetTestingModule();
  const subjects = o.subjects ?? [subject()];
  const plans = o.plans ?? [plan()];
  const detail = { ...plans[0], materials: [], lecture: null } as PlanDetail;
  const api = {
    subjects: vi.fn(() => (o.fail ? throwError(() => o.fail) : of({ subjects, progress: { total_units: 4, completed: 1, in_progress: 0, pending: 3, completion_pct: 25 } }))),
    planningCapabilities: vi.fn(() => of({ extended: !!o.extended, methods: ['lecture'] })),
    planningSummary: vi.fn(() => of({ planned_this_week: 3, delivered_this_week: 2, delivered_total: 9, pending_plans: 1, upcoming_plans: 4, allocations: subjects.length })),
    planningPlans: vi.fn(() => of({ data: plans, pagination: { page: 1, limit: 8, total: plans.length, totalPages: 1 } })),
    planningPlan: vi.fn(() => of(detail)),
    createLessonPlan: vi.fn((_body: unknown) => of({ id: 50 })), saveLessonPlan: vi.fn((_id: number, _body: unknown) => of({})), removeLessonPlan: vi.fn((_id: number) => of({})),
    planningLectures: vi.fn(() => of({ data: [], pagination: { page: 1, limit: 8, total: 0, totalPages: 1 } })),
    planningCoverage: vi.fn(() => of(o.coverage ?? [])),
    overview: vi.fn(() => of({ units: [] })), resources: vi.fn(() => of([])), logLecture: vi.fn(() => of({})), materialBlob: vi.fn(() => of(new Blob())),
  };
  const timetable = { list: vi.fn(() => of({ success: true, data: o.entries ?? [entry()] })) };
  const calendar = { load: vi.fn(() => of({ events: o.holiday ? [{ group: 'holidays', source: 'academic_calendar', status: 'scheduled', title: o.holiday, date: addDays(monday, 1), end_date: addDays(monday, 1) }] : [] })) };
  TestBed.configureTestingModule({
    imports: [FacultyLessonPlanning],
    providers: [provideRouter([]), { provide: FacultyTeachingService, useValue: api }, { provide: TimetableService, useValue: timetable }, { provide: FacultyCalendarService, useValue: calendar }],
  });
  const fixture = TestBed.createComponent(FacultyLessonPlanning);
  fixture.detectChanges();
  fixture.detectChanges();
  return { fixture, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement, api };
}
const text = (el: HTMLElement) => el.textContent ?? '';

describe('Faculty Lesson Planning', () => {
  it('shows the four indicators from the API, never fixed numbers', () => {
    const { el } = setup();
    const cards = [...el.querySelectorAll('.lp-kpi')].map(k => text(k as HTMLElement));
    expect(cards.length).toBe(4);
    expect(cards[0]).toContain('Planned Lessons This Week');
    expect(cards[0]).toContain('3');
    expect(cards[1]).toContain('2');
    expect(cards[1]).toContain('9 in total');
    expect(cards[2]).toContain('Pending Teaching Plans');
    expect(cards[3]).toContain('Upcoming Teaching Sessions');
  });

  it('only offers the faculty member\'s own allocations and asks for the current academic year first', () => {
    const { c, api } = setup({ subjects: [subject(), subject({ allocation_id: 12, subject_code: 'CS302', academic_year_id: 1, academic_year_name: '2025-2026', academic_year_current: 0, semester_id: 3, semester_name: 'Semester 3' })] });
    expect(c.yearId()).toBe(2);
    expect(c.classes().map(s => s.allocation_id)).toEqual([11]);
    expect(api.planningPlans).toHaveBeenCalledWith(expect.objectContaining({ academic_year_id: 2, allocation_id: null }));
    c.onYear('1');
    expect(c.classes().map(s => s.allocation_id)).toEqual([12]);
    expect(c.semesters().map(s => s.id)).toEqual([3]);
  });

  it('shows an empty state when nothing is allocated, and no create action works', () => {
    const { el, c } = setup({ subjects: [] });
    expect(text(el)).toContain('No teaching allocations yet');
    expect(c.hasAllocations()).toBe(false);
  });

  it('shows a permission message with a retry when the server refuses', () => {
    const { el, c, api } = setup({ fail: new HttpErrorResponse({ status: 403 }) });
    expect(text(el)).toContain('do not have permission');
    c.boot();
    expect(api.subjects).toHaveBeenCalledTimes(2);
  });

  it('puts a plan on its day, offers an unplanned timetable session, and clears sessions on a holiday', () => {
    const { c, el } = setup({ plans: [plan()], entries: [entry({ weekday: 2 })], holiday: undefined });
    const days = c.days();
    expect(days[0].plans.length).toBe(1);
    expect(days[1].sessions.length).toBe(1);
    expect(days[1].state).toBe('unplanned');
    expect(text(el)).toContain('+ Plan 10:00');
    const withHoliday = setup({ plans: [], entries: [entry({ weekday: 2 })], holiday: 'Festival' });
    expect(withHoliday.c.days()[1].state).toBe('holiday');
    expect(withHoliday.c.days()[1].sessions.length).toBe(0);
  });

  it('creates a plan with only the basic fields while migration 143 is not applied', () => {
    const { c, api } = setup();
    c.openCreate({ date: addDays(monday, 2), allocation_id: 11 });
    c.planForm.patchValue({ title: 'Stacks', planned_minutes: 45, teaching_method: 'lecture', activities: 'Pair work' });
    c.savePlan();
    const body = api.createLessonPlan.mock.calls[0][0] as unknown as Record<string, unknown>;
    expect(body['allocation_id']).toBe(11);
    expect(body['title']).toBe('Stacks');
    expect('teaching_method' in body).toBe(false);
    expect('activities' in body).toBe(false);
    expect(c.drawerOpen()).toBe(false);
  });

  it('sends the extra teaching fields and linked materials once migration 143 is available', () => {
    const { c, api } = setup({ extended: true });
    c.openCreate({ date: addDays(monday, 2), allocation_id: 11 });
    c.planForm.patchValue({ title: 'Queues', teaching_method: 'lecture', activities: 'Demo', teaching_notes: 'Bring slides' });
    c.toggleMaterial(9);
    c.savePlan();
    const body = api.createLessonPlan.mock.calls[0][0] as unknown as Record<string, unknown>;
    expect(body['teaching_method']).toBe('lecture');
    expect(body['material_ids']).toEqual([9]);
  });

  it('validates required fields before calling the server, and shows the server\'s refusal', () => {
    const { c, api } = setup();
    c.openCreate({ allocation_id: 11 });
    c.savePlan();
    expect(api.createLessonPlan).not.toHaveBeenCalled();
    expect(c.formError()).toContain('required');
    api.createLessonPlan.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409, error: { message: 'x is an institutional holiday (Festival). Choose another date.' } })));
    c.planForm.patchValue({ title: 'T', planned_date: addDays(monday, 1) });
    c.savePlan();
    expect(c.formError()).toContain('institutional holiday');
    expect(c.drawerOpen()).toBe(true);
  });

  it('does not allow a lecture in the future to be recorded', () => {
    const { c, api } = setup();
    c.openLecture(plan({ planned_date: addDays(today, 3) }));
    c.lectureForm.patchValue({ lecture_date: addDays(today, 3) });
    c.saveLecture();
    expect(api.logLecture).not.toHaveBeenCalled();
    expect(c.lectureError()).toContain('future');
  });

  it('records a delivered lecture against the plan and refreshes', () => {
    const { c, api } = setup();
    c.openLecture(plan());
    c.lectureForm.patchValue({ lecture_date: yesterday, duration_minutes: 50, summary: 'Covered insertion' });
    c.saveLecture();
    expect(api.logLecture).toHaveBeenCalledWith(11, expect.objectContaining({ lecture_date: yesterday, lesson_plan_id: 77, duration_minutes: 50, complete_topic: true }));
    expect(c.lecturePlan()).toBeNull();
  });

  it('offers edit and record only for plans that are still planned', () => {
    const { el } = setup({ plans: [plan({ id: 1, status: 'planned' }), plan({ id: 2, status: 'taught' }), plan({ id: 3, status: 'cancelled' })] });
    const rows = [...el.querySelectorAll('.lp-table tbody tr')] as HTMLElement[];
    expect(rows.length).toBe(3);
    expect(rows[0].querySelector('[aria-label="Edit lesson plan"]')).not.toBeNull();
    expect(rows[1].querySelector('[aria-label="Edit lesson plan"]')).toBeNull();
    expect(rows[2].querySelector('[aria-label="Record lecture as delivered"]')).toBeNull();
  });

  it('labels a planned lesson whose date has passed as overdue, not delivered', () => {
    const { c } = setup();
    expect(c.statusText(plan({ planned_date: yesterday }))).toBe('Overdue');
    expect(c.statusText(plan({ planned_date: addDays(today, 2) }))).toBe('Planned');
    expect(c.statusText(plan({ status: 'taught', planned_date: yesterday }))).toBe('Delivered');
  });

  it('cancels and deletes only after confirmation', () => {
    const { c, api } = setup();
    c.ask('cancel', plan());
    expect(api.saveLessonPlan).not.toHaveBeenCalled();
    c.runConfirm();
    expect(api.saveLessonPlan).toHaveBeenCalledWith(77, { status: 'cancelled' });
    c.ask('delete', plan());
    c.runConfirm();
    expect(api.removeLessonPlan).toHaveBeenCalledWith(77);
  });

  it('shows official coverage separately from topics the faculty member added, and never invents a percentage', () => {
    const base: CoverageRow = { allocation_id: 11, subject_code: 'CS301', subject_name: 'Data Structures', class_label: 'A', official_units: 4, official_units_completed: 1,
      official_topics: 8, official_topics_covered: 2, supplementary_topics_covered: 3, lectures: 5, hours_delivered: 4.5, plans_open: 2, topic_coverage_pct: 25, unit_coverage_pct: 25 };
    const { c, el, fixture } = setup({ coverage: [base, { ...base, allocation_id: 12, subject_code: 'CS302', official_units: 0, official_topics: 0, official_topics_covered: 0, topic_coverage_pct: null, unit_coverage_pct: null, supplementary_topics_covered: 0 }] });
    c.setTab('progress');
    fixture.detectChanges();
    const cards = [...el.querySelectorAll('.cover-card')].map(x => text(x as HTMLElement));
    expect(cards[0]).toContain('25% of official topics covered (2 of 8)');
    expect(cards[0]).toContain('3 extra topics (not official)');
    expect(cards[1]).toContain('No official syllabus has been copied');
    expect(cards[1]).not.toContain('%');
  });
});
