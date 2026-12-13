import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AcademicRequests } from './academic-requests';
import { AcademicRequestRow } from '../../core/models/academic-request.model';

const row = (overrides: Partial<AcademicRequestRow> = {}): AcademicRequestRow => ({
  id: 428, request_number: 'REQ-0428', subject: 'Bank account letter', description: null, priority: 'normal', status: 'pending',
  submitted_at: '2027-03-12T04:54:00Z', decided_at: null, decision_note: null, decided_by_name: null, type_id: 1, type_name: 'Bonafide Certificate',
  type_icon: 'description', sla_days: 3, is_overdue: false, student_id: 7, enrollment_id: 'STU10234', student_name: 'Ananya Kapoor',
  student_email: null, course_name: 'B.Tech (CSE)', department_id: 1, department_name: 'Computer Science',
  ...overrides,
});
const page = (rows: unknown[], total = rows.length) => ({ success: true, data: rows, pagination: { page: 1, limit: 10, total, totalPages: Math.max(1, Math.ceil(total / 10)) } });
const options = { types: [{ id: 1, name: 'Bonafide Certificate', icon: 'description', default_priority: 'normal', sla_days: 3, status: 'active' }, { id: 2, name: 'Old Type', icon: 'help', default_priority: 'low', sla_days: null, status: 'inactive' }],
  departments: [{ id: 1, name: 'Computer Science' }], priorities: ['low', 'normal', 'high'], icons: ['description', 'help'] };
const summary = { total: 84, pending: 12, under_review: 7, approved: 52, rejected: 13, cancelled: 0, overdue: 2 };

function setup() {
  TestBed.configureTestingModule({ imports: [AcademicRequests], providers: [provideHttpClient(), provideHttpClientTesting()] });
  const http = TestBed.inject(HttpTestingController);
  const component = TestBed.createComponent(AcademicRequests).componentInstance;
  const take = (suffix: string, params?: Record<string, string>): TestRequest => http.expectOne(req => req.url.endsWith(suffix)
    && Object.entries(params ?? {}).every(([key, value]) => req.params.get(key) === value));
  return { http, component, take };
}

function ready(rows: AcademicRequestRow[] = [row()], total = rows.length) {
  const ctx = setup();
  ctx.take('/academic-requests/options').flush({ success: true, data: options });
  ctx.take('/academic-requests/summary').flush({ success: true, data: summary });
  ctx.take('/academic-requests', { page: '1', limit: '10' }).flush(page(rows, total));
  return ctx;
}

// After any change the page refreshes the summary, the inbox and the options.
const flushRefresh = (http: HttpTestingController) => {
  http.match(req => req.method === 'GET').forEach(req => {
    const url = req.request.url;
    if (url.endsWith('/summary')) req.flush({ success: true, data: summary });
    else if (url.endsWith('/options')) req.flush({ success: true, data: options });
    else if (url.endsWith('/types')) req.flush({ success: true, data: [] });
    else req.flush(page([]));
  });
};

describe('AcademicRequests', () => {
  it('loads requests, the summary and the filter options from the API', () => {
    const { http, component } = ready([row()], 84);
    expect(component.inbox.rows().length).toBe(1);
    expect(component.inbox.total()).toBe(84);
    expect(component.inbox.pages()).toBe(9);
    expect(component.summary()?.approved).toBe(52);
    expect(component.pendingTotal()).toBe(19);
    expect(component.activeTypes().map(type => type.id)).toEqual([1]);
    http.verify();
  });

  it('sends the chosen filters to the server and resets to page one', () => {
    const { http, component, take } = ready();
    component.search = 'REQ-0428';
    component.typeId = '1';
    component.departmentId = '1';
    component.priority = 'high';
    component.status = 'pending';
    component.applyInbox();
    const request = take('/academic-requests', { search: 'REQ-0428', type_id: '1', department_id: '1', priority: 'high', status: 'pending', page: '1' });
    expect(request.request.params.has('queue')).toBe(false);
    request.flush(page([]));
    expect(component.inbox.total()).toBe(0);

    component.resetInbox();
    const cleared = take('/academic-requests', { page: '1' });
    expect(cleared.request.params.has('search')).toBe(false);
    expect(cleared.request.params.has('status')).toBe(false);
    cleared.flush(page([]));
    http.verify();
  });

  it('opens the approval queue with the queue flag and only open statuses', () => {
    const { http, component, take } = ready();
    component.setTab('queue');
    take('/academic-requests', { queue: '1', page: '1' }).flush(page([row()]));
    http.match(req => req.url.endsWith('/summary')).forEach(req => req.flush({ success: true, data: summary }));
    expect(component.queue.rows().length).toBe(1);
    component.queueStatus = 'under_review';
    component.applyQueue();
    take('/academic-requests', { queue: '1', status: 'under_review' }).flush(page([]));
  });

  it('only lets open requests be decided', () => {
    const { component } = ready();
    expect(component.isOpen(row({ status: 'pending' }))).toBe(true);
    expect(component.isOpen(row({ status: 'under_review' }))).toBe(true);
    for (const status of ['approved', 'rejected', 'cancelled'] as const) {
      expect(component.isOpen(row({ status }))).toBe(false);
      component.startDecision('approve', row({ status }));
      expect(component.decision()).toBeNull();
    }
    component.startDecision('review', row({ status: 'under_review' }));
    expect(component.decision()).toBeNull();
  });

  it('approves a request with an optional note and refreshes the page', () => {
    const { http, component } = ready();
    component.startDecision('approve', row());
    expect(component.decisionTitle()).toBe('Approve request');
    component.decisionNote = '  Verified  ';
    component.submitDecision();
    const approve = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/academic-requests/428/approve'));
    expect(approve.request.body).toEqual({ note: 'Verified' });
    approve.flush({ success: true, message: 'Request approved.', data: { ...row({ status: 'approved' }), events: [] } });
    flushRefresh(http);
    expect(component.saving()).toBe(false);
  });

  it('refuses to reject without a reason, then sends the reason', () => {
    const { http, component } = ready();
    component.startDecision('reject', row());
    component.decisionNote = '  ';
    component.submitDecision();
    expect(component.formError()).toBe('Give a reason for rejecting this request.');
    http.expectNone(req => req.method === 'POST');

    component.decisionNote = 'Documents missing';
    component.submitDecision();
    const reject = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/academic-requests/428/reject'));
    expect(reject.request.body).toEqual({ note: 'Documents missing' });
    reject.flush({ success: false, message: 'This request is already approved.' }, { status: 409, statusText: 'Conflict' });
    expect(component.formError()).toBe('This request is already approved.');
    expect(component.saving()).toBe(false);
    flushRefresh(http);
  });

  it('checks a logged request before sending it and sends the type default priority choice', () => {
    const { http, component } = ready();
    component.submitLog();
    expect(component.formError()).toBe('Choose a student.');
    component.picked.set({ id: 7, enrollment_id: 'STU10234', full_name: 'Ananya Kapoor', email: null, course_name: 'B.Tech', department_name: 'CS' });
    component.submitLog();
    expect(component.formError()).toBe('Choose a request type.');
    component.logType = 1;
    component.typeChosen();
    expect(component.logPriority).toBe('normal');
    component.logSubject = 'ab';
    component.submitLog();
    expect(component.formError()).toBe('Enter a subject of at least 3 characters.');

    component.logSubject = ' Bank letter ';
    component.logPriority = 'high';
    component.submitLog();
    const create = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/academic-requests'));
    expect(create.request.body).toEqual({ student_id: 7, type_id: 1, subject: 'Bank letter', description: undefined, priority: 'high' });
    create.flush({ success: false, message: 'Ananya Kapoor already has an open Bonafide Certificate request (REQ-0012).' }, { status: 409, statusText: 'Conflict' });
    expect(component.formError()).toContain('already has an open');
    expect(component.saving()).toBe(false);
  });

  it('validates a request type before saving and keeps the save button off when nothing changed', () => {
    const { http, component } = ready();
    component.openType();
    component.typeDraft.name = 'x';
    component.submitType();
    expect(component.formError()).toBe('Enter a name of at least 2 characters.');
    component.typeDraft.name = 'Fee Waiver';
    component.typeDraft.sla_days = 0;
    component.submitType();
    expect(component.formError()).toBe('Target days must be a whole number from 1 to 90.');

    component.typeDraft.sla_days = 4;
    component.submitType();
    const create = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/academic-requests/types'));
    expect(create.request.body.name).toBe('Fee Waiver');
    expect(create.request.body.sla_days).toBe(4);
    create.flush({ success: false, message: 'A request type with this name already exists.' }, { status: 409, statusText: 'Conflict' });
    expect(component.formError()).toBe('A request type with this name already exists.');

    const existing = { id: 1, name: 'Bonafide Certificate', description: null, icon: 'description', default_priority: 'normal' as const, sla_days: 3, status: 'active' as const, request_count: 5, open_count: 1 };
    component.openType(existing);
    expect(component.typeChanged()).toBe(false);
    component.typeDraft.status = 'inactive';
    expect(component.typeChanged()).toBe(true);
  });

  it('loads the report with the chosen dates and blocks a backwards range', () => {
    const { http, component, take } = ready();
    component.reportFrom = '2027-03-10';
    component.reportTo = '2027-03-01';
    component.loadReport();
    expect(component.reportError()).toBe('The end date cannot be before the start date.');
    http.expectNone(req => req.url.endsWith('/reports'));

    component.reportFrom = '2027-03-01';
    component.reportTo = '2027-03-31';
    component.loadReport();
    take('/academic-requests/reports', { from: '2027-03-01', to: '2027-03-31' }).flush({
      success: true, data: { range: { from: '2027-03-01', to: '2027-03-31' }, totals: { pending: 1, under_review: 0, approved: 2, rejected: 1, cancelled: 0 }, total: 4,
        by_type: [], by_department: [], monthly: [{ month: '2027-03', total: 4 }], avg_decision_hours: 5.3, overdue_open: 0 },
    });
    expect(component.report()?.total).toBe(4);
    expect(component.durationLabel(5.3)).toBe('5.3 h');
    expect(component.durationLabel(null)).toBe('—');
    expect(component.durationLabel(72)).toBe('3 days');
    expect(component.monthLabel('2027-03')).toContain('27');
  });

  it('shows a clear error when the request tables are missing', () => {
    const { component, take } = setup();
    take('/academic-requests/options').flush({ success: false, message: 'Academic requests setup is pending. Run the 129_academic_requests migration.' }, { status: 503, statusText: 'Unavailable' });
    take('/academic-requests/summary').flush({ success: false }, { status: 503, statusText: 'Unavailable' });
    take('/academic-requests', { page: '1' }).flush({ success: false, message: 'Academic requests setup is pending. Run the 129_academic_requests migration.' }, { status: 503, statusText: 'Unavailable' });
    expect(component.inbox.error()).toContain('129_academic_requests');
    expect(component.optionsError()).toContain('129_academic_requests');
  });
});
