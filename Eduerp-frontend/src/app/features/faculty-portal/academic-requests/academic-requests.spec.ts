import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { FacultyAcademicRequestService, FacultyRequest, RequestDetail, RequestOptions, RequestSummary } from '../../../core/services/faculty-academic-request.service';
import { FacultyAcademicRequests } from './academic-requests';

const request = (over: Partial<FacultyRequest> = {}): FacultyRequest => ({
  id: 1, request_number: 'REQ-0001', subject: 'Leave for 3 days', description: 'Medical appointment', priority: 'normal', status: 'pending', submitted_at: '2026-12-14T09:00:00.000Z',
  decided_at: null, decision_note: null, decided_by_name: null, type_id: 2, type_name: 'Leave Request', type_icon: 'event_busy', sla_days: 2, due_date: '2026-12-16', is_overdue: false,
  created_by_me: true, student_id: 101, enrollment_id: 'CSE23056', student_name: 'Ananya Gupta', course_name: 'BTech', section_name: 'A', academic_year_id: 2, academic_year_name: '2026-2027', ...over,
});
const detail = (over: Partial<RequestDetail> = {}): RequestDetail => ({
  ...request(), events: [{ id: 1, action: 'submitted', from_status: null, to_status: 'pending', note: null, performer_name: 'Faculty One', created_at: '2026-12-14T09:00:00.000Z' }], ...over,
});
const summary: RequestSummary = { total: 9, pending: 2, under_review: 3, approved: 2, rejected: 1, cancelled: 1, overdue: 1, decided_this_month: 3, open: 5 };
const options: RequestOptions = {
  types: [{ id: 2, name: 'Leave Request', icon: 'event_busy', default_priority: 'normal', sla_days: 2 }, { id: 4, name: 'Exam Recheck', icon: 'fact_check', default_priority: 'high', sla_days: 7 }],
  priorities: ['low', 'normal', 'high'], academic_years: [{ id: 2, name: '2026-2027', current: true }, { id: 1, name: '2025-2026', current: false }],
};
const paged = <T>(data: T[], over = {}) => ({ data, pagination: { page: 1, limit: 5, total: data.length, totalPages: 1, ...over } });

function setup(o: { rows?: FacultyRequest[]; fail?: HttpErrorResponse; summary?: RequestSummary } = {}) {
  TestBed.resetTestingModule();
  const rows = o.rows ?? [request()];
  const api = {
    options: vi.fn(() => (o.fail ? throwError(() => o.fail) : of(options))),
    summary: vi.fn((_y?: unknown) => of(o.summary ?? summary)),
    list: vi.fn((_q: unknown) => of(paged(rows))),
    tracker: vi.fn((_q: unknown) => of(paged(rows))),
    get: vi.fn((id: number) => of(detail({ id, request_number: `REQ-000${id}` }))),
    students: vi.fn((_s: string) => of([{ id: 101, enrollment_id: 'CSE23056', full_name: 'Ananya Gupta', section_name: 'A', course_name: 'BTech' }])),
    activity: vi.fn((_q: unknown) => of(paged([{ id: 1, request_id: 1, request_number: 'REQ-0001', action: 'approved', note: 'Fine', performer_name: 'Admin', created_at: '2026-12-15T10:00:00.000Z', type_name: 'Leave Request', student_name: 'Ananya Gupta' }], { limit: 8 }))),
    create: vi.fn((_b: unknown) => of(detail({ id: 50, request_number: 'REQ-0050' }))),
    cancel: vi.fn((id: number, _n?: string) => of(detail({ id, request_number: `REQ-000${id}`, status: 'cancelled' }))),
  };
  TestBed.configureTestingModule({ imports: [FacultyAcademicRequests], providers: [{ provide: FacultyAcademicRequestService, useValue: api }] });
  const fixture = TestBed.createComponent(FacultyAcademicRequests);
  fixture.detectChanges();
  fixture.detectChanges();
  return { fixture, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement, api };
}
const text = (e: Element) => e.textContent ?? '';

describe('Faculty Academic Requests', () => {
  it('shows the four indicators and the workflow board exactly as the API reports them', () => {
    const { el } = setup();
    const cards = [...el.querySelectorAll('.ar-kpi')].map(text);
    expect(cards[0]).toContain('Open Requests'); expect(cards[0]).toContain('5');
    expect(cards[1]).toContain('Awaiting Review'); expect(cards[1]).toContain('2');
    expect(cards[2]).toContain('Decided This Month'); expect(cards[2]).toContain('3');
    expect(cards[3]).toContain('Overdue'); expect(cards[3]).toContain('1');
    const stages = [...el.querySelectorAll('.stage')].map(text);
    expect(stages[1]).toContain('Under Review'); expect(stages[1]).toContain('3');
  });

  it('starts on the current academic session and sends every filter to the server', () => {
    const { c, api } = setup();
    expect(c.yearId()).toBe(2);
    c.onType('4'); c.onPriority('high'); c.onYear('1');
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ type_id: 4, priority: 'high', academic_year_id: 1, page: 1 }));
    for (const call of api.list.mock.calls) expect(JSON.stringify(call)).not.toMatch(/faculty|created_by/);
    c.stage('approved');
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'approved' }));
    c.stage('approved');
    expect(c.status()).toBe('');
  });

  it('opens the first request\'s details and builds the approval chain from the real events', () => {
    const { c, el } = setup();
    expect(c.selected()?.id).toBe(1);
    expect(text(el.querySelector('.ar-details')!)).toContain('Leave for 3 days');
    const steps = (d: RequestDetail) => c.chain(d).map(s => `${s.label}:${s.state}`);
    expect(steps(detail({ status: 'pending' }))).toEqual(['Submitted:done', 'Under Review:current', 'Decision:todo']);
    const reviewed = { id: 2, action: 'under_review', from_status: 'pending', to_status: 'under_review', note: null, performer_name: 'Admin', created_at: '2026-12-15T09:00:00.000Z' };
    expect(steps(detail({ status: 'under_review', events: [reviewed] }))).toEqual(['Submitted:done', 'Under Review:current', 'Decision:todo']);
    expect(steps(detail({ status: 'approved', decided_at: '2026-12-16T09:00:00.000Z', events: [reviewed] }))).toEqual(['Submitted:done', 'Under Review:done', 'Approved:done']);
    expect(steps(detail({ status: 'rejected', decided_at: '2026-12-16T09:00:00.000Z', events: [reviewed] }))).toEqual(['Submitted:done', 'Under Review:done', 'Rejected:bad']);
    expect(c.chain(detail({ status: 'cancelled' }))[1].sub).toBe('Skipped');
  });

  it('offers Cancel only for the faculty member\'s own open requests', () => {
    const { c } = setup();
    expect(c.canCancel(request({ status: 'pending', created_by_me: true }))).toBe(true);
    expect(c.canCancel(request({ status: 'under_review', created_by_me: true }))).toBe(true);
    expect(c.canCancel(request({ status: 'pending', created_by_me: false }))).toBe(false);
    expect(c.canCancel(request({ status: 'approved', created_by_me: true }))).toBe(false);
    expect(c.canCancel(request({ status: 'cancelled', created_by_me: true }))).toBe(false);
  });

  it('cancels only after confirmation and sends the note', () => {
    const { c, api } = setup();
    c.askCancel(request());
    expect(api.cancel).not.toHaveBeenCalled();
    c.cancelNote.set('Raised by mistake');
    c.runCancel();
    expect(api.cancel).toHaveBeenCalledWith(1, 'Raised by mistake');
    expect(c.cancelTarget()).toBeNull();
    expect(c.selected()?.status).toBe('cancelled');
  });

  it('does not submit without a student from the class list, and validates the form', () => {
    const { c, api } = setup();
    c.openCreate();
    c.form.patchValue({ type_id: 2, subject: 'Leave for 3 days' });
    c.save();
    expect(api.create).not.toHaveBeenCalled();
    expect(c.formError()).toContain('Choose a student');
    c.chooseStudent({ id: 101, enrollment_id: 'CSE23056', full_name: 'Ananya Gupta', section_name: 'A', course_name: 'BTech' });
    c.form.patchValue({ subject: 'x' });
    c.save();
    expect(api.create).not.toHaveBeenCalled();
    expect(c.formError()).toContain('required fields');
  });

  it('sends the new request with the chosen student, then shows it as the selected one', () => {
    const { c, api } = setup();
    c.openCreate();
    c.chooseStudent({ id: 101, enrollment_id: 'CSE23056', full_name: 'Ananya Gupta', section_name: 'A', course_name: 'BTech' });
    c.form.patchValue({ type_id: 4, subject: 'Recheck of Unit Test 2', description: 'Marks look low' });
    c.onTypePicked();
    expect(c.form.controls.priority.value).toBe('high');
    c.save();
    expect(api.create).toHaveBeenCalledWith({ student_id: 101, type_id: 4, subject: 'Recheck of Unit Test 2', description: 'Marks look low', priority: 'high' });
    expect(c.dialogOpen()).toBe(false);
    expect(c.selected()?.request_number).toBe('REQ-0050');
    expect(c.notice()).toContain('REQ-0050');
  });

  it('keeps the dialog open and shows the server\'s reason when a duplicate open request is refused', () => {
    const { c, api } = setup();
    api.create.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409, error: { message: 'Ananya already has an open Leave Request (REQ-0009).' } })));
    c.openCreate();
    c.chooseStudent({ id: 101, enrollment_id: 'CSE23056', full_name: 'Ananya Gupta', section_name: null, course_name: null });
    c.form.patchValue({ type_id: 2, subject: 'Leave again' });
    c.save();
    expect(c.formError()).toContain('already has an open');
    expect(c.dialogOpen()).toBe(true);
  });

  it('loads the approval tracker and recent activity from their own endpoints', () => {
    const { c, api, fixture, el } = setup();
    c.setTab('tracker');
    expect(api.tracker).toHaveBeenCalled();
    c.setTab('activity');
    fixture.detectChanges();
    expect(api.activity).toHaveBeenCalledWith(expect.objectContaining({ academic_year_id: 2 }));
    expect(text(el)).toContain('Request approved');
  });

  it('shows an empty state with no requests, and an error with retry', () => {
    const empty = setup({ rows: [] });
    expect(text(empty.el)).toContain('No academic requests yet');
    const failed = setup({ fail: new HttpErrorResponse({ status: 403, error: { message: 'You do not have permission to do this.' } }) });
    expect(text(failed.el)).toContain('do not have permission');
  });

  it('exports every page of the filtered log, never more than ten pages', async () => {
    const { c, api } = setup();
    const created = vi.fn(() => 'blob:x');
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    api.list.mockImplementation((q: unknown) => of(paged([request({ id: (q as { page: number }).page })], { page: (q as { page: number }).page, totalPages: 25, total: 25 })));
    await c.exportLog();
    expect(api.list.mock.calls.filter(call => (call[0] as { limit: number }).limit === 100).length).toBe(10);
    expect(click).toHaveBeenCalled();
    expect(c.notice()).toContain('Exported 10');
    click.mockRestore();
  });
});
