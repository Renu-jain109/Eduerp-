import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MentorAllocation } from './mentor-allocation';
import { MentorAllocationRow } from '../../core/models/mentor-allocation.model';

const row = (overrides: Partial<MentorAllocationRow> = {}): MentorAllocationRow => ({
  id: 1, status: 'active', allocated_on: '2026-12-10', ended_on: null, notes: null, student_id: 7, enrollment_id: 'ENR1',
  student_name: 'Aditi Sharma', student_email: 'aditi@example.com', faculty_id: 3, faculty_code: 'FAC3', faculty_name: 'Dr. Neha Kapoor',
  course_id: 1, course_name: 'MCA', department_id: 1, department_name: 'Computer Science', semester_name: 'MCA Sem IV', academic_year_id: 1, academic_year_name: '2026-2027',
  ...overrides,
});
const page = (rows: unknown[], total = rows.length) => ({ success: true, data: rows, pagination: { page: 1, limit: 10, total, totalPages: Math.max(1, Math.ceil(total / 10)) } });

function setup() {
  TestBed.configureTestingModule({ imports: [MentorAllocation], providers: [provideHttpClient(), provideHttpClientTesting()] });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(MentorAllocation);
  const component = fixture.componentInstance;
  const take = (suffix: string, params?: Record<string, string>): TestRequest => http.expectOne(req => req.url.endsWith(suffix)
    && Object.entries(params ?? {}).every(([key, value]) => req.params.get(key) === value));
  return { http, component, take };
}

describe('MentorAllocation', () => {
  it('loads allocations, summary and filter options from the API', () => {
    const { http, component, take } = setup();
    take('/mentor-allocations/options').flush({ success: true, data: { departments: [{ id: 1, name: 'Computer Science' }], courses: [], academic_years: [], mentors: [] } });
    take('/mentor-allocations/summary').flush({ success: true, data: { active: 1, pending: 0, ended: 0, mentors_in_use: 1, unallocated_students: 4, eligible_mentors: 2 } });
    const list = take('/mentor-allocations', { page: '1', limit: '10' });
    expect(list.request.params.has('status')).toBe(false);
    list.flush(page([row()], 56));

    expect(component.allocations.rows().length).toBe(1);
    expect(component.allocations.total()).toBe(56);
    expect(component.allocations.pages()).toBe(6);
    expect(component.summary()?.unallocated_students).toBe(4);
    expect(component.program(row())).toBe('MCA • Sem IV');
    http.verify();
  });

  it('applies filters on the server and keeps ended rows out of the selection', () => {
    const { http, component, take } = setup();
    take('/mentor-allocations/options').flush({ success: true, data: { departments: [], courses: [], academic_years: [], mentors: [] } });
    take('/mentor-allocations/summary').flush({ success: true, data: { active: 0, pending: 0, ended: 0, mentors_in_use: 0, unallocated_students: 0, eligible_mentors: 0 } });
    take('/mentor-allocations').flush(page([]));

    component.search = 'aditi';
    component.statusFilter = 'ended';
    component.apply();
    const filtered = take('/mentor-allocations', { search: 'aditi', status: 'ended', page: '1' });
    filtered.flush(page([row({ id: 1, status: 'ended' }), row({ id: 2, status: 'active' })]));

    component.toggleRow(component.allocations.rows()[0]);
    expect(component.selected().size).toBe(0);
    component.toggleAll();
    expect([...component.selected()]).toEqual([2]);
    http.verify();
  });

  it('sends the chosen mentor and students when allocating', () => {
    const { http, component, take } = setup();
    take('/mentor-allocations/options').flush({ success: true, data: { departments: [], courses: [], academic_years: [], mentors: [] } });
    take('/mentor-allocations/summary').flush({ success: true, data: { active: 0, pending: 0, ended: 0, mentors_in_use: 0, unallocated_students: 0, eligible_mentors: 0 } });
    take('/mentor-allocations').flush(page([]));

    component.saving.set(false);
    component.submitAllocate();
    expect(component.formError()).toBe('Choose a mentor.');

    component.allocMentor = 3;
    component.submitAllocate();
    expect(component.formError()).toBe('Choose at least one student.');

    component.picked.set(new Map([[7, { id: 7, enrollment_id: 'ENR1', full_name: 'Aditi Sharma', email: null, course_name: 'MCA', semester_name: 'Sem IV', department_name: 'CS' }]]));
    component.submitAllocate();
    const create = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/mentor-allocations'));
    expect(create.request.body).toEqual({ faculty_id: 3, student_ids: [7], status: 'active', notes: undefined });
    create.flush({ success: false, message: 'Already has a mentor: Aditi Sharma.' }, { status: 409, statusText: 'Conflict' });
    expect(component.formError()).toContain('Already has a mentor');
    expect(component.saving()).toBe(false);
  });

  it('shows a clear error when the allocation tables are missing', () => {
    const { component, take } = setup();
    take('/mentor-allocations/options').flush({ success: false, message: 'Mentor allocation setup is pending. Run the 125_mentor_allocations migration.' }, { status: 503, statusText: 'Unavailable' });
    take('/mentor-allocations/summary').flush({ success: false }, { status: 503, statusText: 'Unavailable' });
    take('/mentor-allocations').flush({ success: false, message: 'Mentor allocation setup is pending. Run the 125_mentor_allocations migration.' }, { status: 503, statusText: 'Unavailable' });
    expect(component.allocations.error()).toContain('125_mentor_allocations');
    expect(component.optionsError()).toContain('125_mentor_allocations');
  });
});

describe('MentorAllocation changes', () => {
  function ready() {
    const ctx = setup();
    ctx.take('/mentor-allocations/options').flush({ success: true, data: { departments: [], courses: [], academic_years: [], mentors: [] } });
    ctx.take('/mentor-allocations/summary').flush({ success: true, data: { active: 2, pending: 0, ended: 0, mentors_in_use: 1, unallocated_students: 0, eligible_mentors: 2 } });
    ctx.take('/mentor-allocations').flush(page([row({ id: 1 }), row({ id: 2, status: 'pending' })]));
    return ctx;
  }
  // After any change the page refreshes the list, summary and options.
  const flushRefresh = (http: HttpTestingController) => {
    http.match(req => req.method === 'GET').forEach(req => {
      if (req.request.url.endsWith('/summary')) req.flush({ success: true, data: { active: 0, pending: 0, ended: 0, mentors_in_use: 0, unallocated_students: 0, eligible_mentors: 0 } });
      else if (req.request.url.endsWith('/options')) req.flush({ success: true, data: { departments: [], courses: [], academic_years: [], mentors: [] } });
      else req.flush(page([]));
    });
  };

  it('sends only a real change when editing and blocks a no-op save', () => {
    const { http, component } = ready();
    component.openEdit(component.allocations.rows()[0]);
    expect(component.editChanged()).toBe(false);
    component.submitEdit();
    http.expectNone(req => req.method === 'PATCH');

    component.editMentor = 8;
    expect(component.editChanged()).toBe(true);
    component.submitEdit();
    const patch = http.expectOne(req => req.method === 'PATCH' && req.url.endsWith('/mentor-allocations/1'));
    expect(patch.request.body).toEqual({ faculty_id: 8, notes: null });
    patch.flush({ success: true, data: row() });
    flushRefresh(http);
    expect(component.saving()).toBe(false);
  });

  it('does not allow editing or ending an allocation that already ended', () => {
    const { http, component } = ready();
    const ended = row({ id: 9, status: 'ended' });
    component.openEdit(ended);
    expect(component.editRow()).toBeNull();
    component.askEnd(ended);
    expect(component.confirmState()).toBeNull();
    http.verify();
  });

  it('ends one allocation only after the confirmation step runs', () => {
    const { http, component } = ready();
    component.askEnd(component.allocations.rows()[0]);
    http.expectNone(req => req.method === 'POST');
    expect(component.confirmState()?.title).toBe('End this allocation?');
    component.confirmRun();
    const end = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/mentor-allocations/1/end'));
    end.flush({ success: true, data: row({ status: 'ended' }) });
    flushRefresh(http);
  });

  it('changes the mentor for every selected row in one request and clears the selection', () => {
    const { http, component } = ready();
    component.toggleAll();
    expect([...component.selected()]).toEqual([1, 2]);
    component.reassignMentor = '';
    component.submitBulkReassign();
    expect(component.formError()).toBe('Choose a mentor.');
    component.reassignMentor = 8;
    component.submitBulkReassign();
    const bulk = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/mentor-allocations/bulk'));
    expect(bulk.request.body).toEqual({ action: 'reassign', allocation_ids: [1, 2], faculty_id: 8 });
    bulk.flush({ success: true, message: '2 allocations updated.', data: { changed: 2 } });
    flushRefresh(http);
    expect(component.selected().size).toBe(0);
  });

  it('activates a pending allocation through the activate endpoint', () => {
    const { http, component } = ready();
    component.activate(2);
    const activate = http.expectOne(req => req.method === 'POST' && req.url.endsWith('/mentor-allocations/2/activate'));
    activate.flush({ success: true, data: row({ id: 2 }) });
    flushRefresh(http);
  });

  it('loads the history tab from its own endpoint with the chosen event filter', () => {
    const { http, component, take } = ready();
    component.historyAction = 'reassigned';
    component.setTab('history');
    const history = take('/mentor-allocations/history', { action: 'reassigned', page: '1' });
    history.flush(page([{ id: 1, allocation_id: 1, action: 'reassigned', note: null, performer_name: 'Admin', created_at: '2026-12-11T10:00:00Z', faculty_name: 'B', faculty_code: 'F2', previous_faculty_name: 'A', previous_faculty_code: 'F1', student_name: 'Aditi', enrollment_id: 'ENR1' }]));
    http.match(req => req.url.endsWith('/summary')).forEach(req => req.flush({ success: true, data: { active: 0, pending: 0, ended: 0, mentors_in_use: 0, unallocated_students: 0, eligible_mentors: 0 } }));
    expect(component.historyList.rows().length).toBe(1);
    expect(component.actionLabel['reassigned']).toBe('Reassigned');
  });
});

describe('MentorAllocation follow-up fixes', () => {
  const mentor = (id: number, active: number, pending = 0) => ({ id, faculty_code: `F${id}`, full_name: `Mentor ${id}`, email: null, department_id: 1, department_name: 'CS', designation: null, active_mentees: active, pending_mentees: pending });

  function ready(maxMentees: number | null, mentors = [mentor(3, 1), mentor(8, 4, 1)]) {
    const ctx = setup();
    ctx.take('/mentor-allocations/options').flush({ success: true, data: { departments: [], courses: [], academic_years: [], mentors, max_mentees: maxMentees } });
    ctx.take('/mentor-allocations/summary').flush({ success: true, data: { active: 0, pending: 0, ended: 0, mentors_in_use: 0, unallocated_students: 0, eligible_mentors: 0 } });
    ctx.take('/mentor-allocations').flush(page([row()]));
    return ctx;
  }

  it('shows open mentees against the limit and marks a full mentor', () => {
    const { component } = ready(5);
    const [open, full] = component.options()!.mentors;
    expect(component.mentorLabel(open)).toBe('Mentor 3 (F3) · 1 / 5 mentees');
    expect(component.mentorLabel(full)).toBe('Mentor 8 (F8) · 5 / 5 mentees');
    expect(component.mentorFull(open)).toBe(false);
    expect(component.mentorFull(full)).toBe(true);
    expect(component.mentorFull(full, 8)).toBe(false);
  });

  it('shows plain counts and never marks a mentor full when the server has no limit', () => {
    const { component } = ready(null);
    const full = component.options()!.mentors[1];
    expect(component.mentorLabel(full)).toBe('Mentor 8 (F8) · 5 mentees');
    expect(component.mentorFull(full)).toBe(false);
  });

  it('keeps the current mentor available in the edit dialog even when they are no longer eligible', () => {
    const { component } = ready(null, [mentor(8, 0)]);
    component.openEdit(row({ faculty_id: 3 }));
    expect(component.editMentorUnavailable()).toBe(true);
    expect(component.editMentor).toBe(3);
    component.openEdit(row({ faculty_id: 8 }));
    expect(component.editMentorUnavailable()).toBe(false);
  });

  it('filters the history tab by mentor', () => {
    const { http, component, take } = ready(null);
    component.historyMentor = 8;
    component.setTab('history');
    take('/mentor-allocations/history', { faculty_id: '8', page: '1' }).flush(page([]));
    http.match(req => req.url.endsWith('/summary')).forEach(req => req.flush({ success: true, data: { active: 0, pending: 0, ended: 0, mentors_in_use: 0, unallocated_students: 0, eligible_mentors: 0 } }));
    expect(component.historyList.total()).toBe(0);
  });
});
