import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { FacultyAttendance, addDays, mondayOf } from './attendance';
import { AttendanceSlot, AttendanceWeek } from '../../../core/services/faculty-attendance.service';
import { FacultyClass } from '../../../core/services/faculty-classes.service';

const cls = (o: Partial<FacultyClass> = {}): FacultyClass => ({
  allocation_id: 1, subject_id: 10, subject_code: 'CS301', subject_name: 'Data Structures', subject_type: 'theory',
  course_id: 1, course_name: 'B.Tech', department_name: 'CS', semester_id: 5, semester_name: 'V', section_id: 7, section_name: 'A',
  batch_id: null, batch_name: null, academic_year_id: 3, academic_year_name: '2026-2027', status: 'active',
  student_count: 3, sessions_week: 3, weekly_hours: 3, rooms: 'A-1', ...o,
});
const slot = (o: Partial<AttendanceSlot> = {}): AttendanceSlot => ({
  key: 'k1', date: '2026-12-14', state: 'pending', holiday: null, allocation_id: 1, subject_code: 'CS301', subject_name: 'Data Structures', subject_type: 'theory',
  course_name: 'B.Tech', semester_name: 'V', section_name: 'A', batch_name: null, student_count: 3, timetable_entry_id: 11,
  start_time: '10:00', end_time: '10:45', room: 'A-1', session_type: 'theory', session_id: null, recorded: 0, present: 0, absent: 0, late: 0, excused: 0, ...o,
});
const week = (slots: AttendanceSlot[]): AttendanceWeek => ({
  start: '2026-12-14', end: '2026-12-20', today: '2026-12-15', minimum_attendance: 75, slots, holidays: [],
  summary: { total: 0, marked: 0, pending: 0, upcoming: 0, holiday: 0, average_attendance: null },
});
const STUDENTS = [{ id: 101, student_id: 'E101', full_name: 'Asha Rao' }, { id: 102, student_id: 'E102', full_name: 'Ravi Kumar' }, { id: 103, student_id: 'E103', full_name: 'Meera Nair' }];

describe('FacultyAttendance', () => {
  let fixture: ComponentFixture<FacultyAttendance>;
  let c: FacultyAttendance;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FacultyAttendance],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    fixture = TestBed.createComponent(FacultyAttendance);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    c.weekStart.set('2026-12-14');
  });
  afterEach(() => http.match(() => true));

  const boot = (slots: AttendanceSlot[], classes = [cls()]) => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-classes') && r.method === 'GET').flush({ data: { academic_years: [{ id: 3, name: '2026-2027', is_current: true }], academic_year_id: 3, classes, summary: { classes: 1, students: 3, subjects: 1, sessions_week: 3 } } });
    http.expectOne(r => r.url.endsWith('/faculty-attendance/week')).flush({ data: week(slots) });
    http.match(r => r.url.endsWith('/attendance/sessions')).forEach(r => r.flush({ success: true, data: [], pagination: { page: 1, limit: 6, total: 0, totalPages: 0 } }));
    http.match(r => r.url.endsWith('/faculty-classes/students')).forEach(r => r.flush({ data: { academic_year_id: 3, minimum_attendance: 75, data: [], pagination: { page: 1, limit: 4, total: 0, totalPages: 0 }, summary: { students: 0, sections: 0, average_attendance: null, needs_attention: 0 } } }));
    fixture.detectChanges();
  };
  const openRoster = (s: AttendanceSlot, saved: { student_id: number; status: string }[] | null = null) => {
    c.openSlot(s);
    http.expectOne(r => r.url.endsWith('/attendance/roster')).flush({ success: true, data: STUDENTS });
    http.expectOne(r => r.url.endsWith(`/faculty-classes/${s.allocation_id}/roster`)).flush({ data: { minimum_attendance: 75, students: [{ id: 101, enrollment_no: 'E101', full_name: 'Asha Rao', attendance: 60, status: 'needs_attention' }] } });
    if (s.session_id) http.expectOne(r => r.url.endsWith(`/attendance/sessions/${s.session_id}`)).flush({ success: true, data: { id: s.session_id, records: saved ?? [] } });
    http.match(r => r.url.endsWith('/faculty-classes/students')).forEach(r => r.flush({ data: { academic_year_id: 3, minimum_attendance: 75, data: [], pagination: { page: 1, limit: 4, total: 0, totalPages: 0 }, summary: { students: 0, sections: 0, average_attendance: null, needs_attention: 0 } } }));
    fixture.detectChanges();
  };

  it('uses Monday-based weeks', () => {
    expect(mondayOf('2026-12-17')).toBe('2026-12-14');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('computes KPI cards from real slots and never shows a fake 0% when nothing is marked', () => {
    boot([slot({ key: 'a', state: 'marked', session_id: 5, present: 8, late: 1, absent: 1 }), slot({ key: 'b', state: 'pending' }), slot({ key: 'h', state: 'holiday', holiday: 'Winter Break' })]);
    expect(c.kpi()).toEqual({ total: 2, marked: 1, pending: 1, average: 90 });
    c.week.set(week([slot({ key: 'b', state: 'pending' })]));
    expect(c.kpi()?.average).toBeNull();
  });

  it('starts every student unmarked and refuses to submit until each has a status', () => {
    boot([slot()]);
    openRoster(slot());
    expect(c.counts().unmarked).toBe(3);
    c.openConfirm();
    expect(c.confirmOpen()).toBe(false);
    expect(c.saveError()).toContain('3 still unmarked');
    http.expectNone(r => r.method === 'POST');
  });

  it('Mark all present only fills unmarked students, and submit posts the timetable slot', () => {
    boot([slot()]);
    openRoster(slot());
    c.mark(102, 'absent');
    c.markAllPresent();
    expect(c.marks().get(101)).toBe('present');
    expect(c.marks().get(102)).toBe('absent');
    c.openConfirm();
    expect(c.confirmOpen()).toBe(true);
    c.submit();
    const post: TestRequest = http.expectOne(r => r.url.endsWith('/attendance/sessions') && r.method === 'POST');
    expect(post.request.body.allocation_id).toBe(1);
    expect(post.request.body.session_date).toBe('2026-12-14');
    expect(post.request.body.timetable_entry_id).toBe(11);
    expect(post.request.body.records.length).toBe(3);
    post.flush({ success: true, data: { id: 50 } });
    expect(c.target()?.session_id).toBe(50);
    expect(c.toast()).toContain('submitted');
  });

  it('a submitted session saves a correction with a required reason', () => {
    const s = slot({ state: 'marked', session_id: 40 });
    boot([s]);
    openRoster(s, [{ student_id: 101, status: 'present' }, { student_id: 102, status: 'present' }, { student_id: 103, status: 'absent' }]);
    expect(c.isCorrection()).toBe(true);
    expect(c.dirty()).toBe(false);
    c.mark(103, 'late');
    c.openConfirm();
    c.submit();
    expect(c.saveError()).toContain('reason');
    http.expectNone(r => r.method === 'PATCH');
    c.reason.set('Arrived at 10:12');
    c.submit();
    const patch = http.expectOne(r => r.url.endsWith('/attendance/sessions/40') && r.method === 'PATCH');
    expect(patch.request.body.reason).toBe('Arrived at 10:12');
  });

  it('holiday and future sessions are read-only', () => {
    const h = slot({ state: 'holiday', holiday: 'Winter Break' });
    boot([h]);
    openRoster(h);
    expect(c.locked()).toBe(true);
    c.markAllPresent();
    expect(c.marks().size).toBe(0);
  });

  it('shows the server message when a duplicate submit is refused', () => {
    boot([slot()]);
    openRoster(slot());
    c.markAllPresent();
    c.openConfirm();
    c.submit();
    http.expectOne(r => r.url.endsWith('/attendance/sessions') && r.method === 'POST').flush({ message: 'Attendance has already been submitted for this class session.' }, { status: 409, statusText: 'Conflict' });
    expect(c.saveError()).toContain('already been submitted');
  });

  it('filters the roster by search and at-risk students', () => {
    boot([slot()]);
    openRoster(slot());
    c.rosterSearch.set('e102');
    expect(c.filteredRoster().map(r => r.id)).toEqual([102]);
    c.rosterSearch.set('');
    c.setChip('risk');
    expect(c.filteredRoster().map(r => r.id)).toEqual([101]);
  });

  it('creates an unscheduled session for a past date and posts it without a timetable entry', () => {
    boot([]);
    c.openCreate();
    c.createDate.set('2099-01-01');
    c.confirmCreate();
    expect(c.createError()).toContain('future');
    c.createDate.set('2026-12-10');
    c.confirmCreate();
    http.expectOne(r => r.url.endsWith('/attendance/roster')).flush({ success: true, data: STUDENTS });
    http.expectOne(r => r.url.endsWith('/faculty-classes/1/roster')).flush({ data: { minimum_attendance: 75, students: [] } });
    expect(c.target()?.timetable_entry_id).toBeNull();
    c.markAllPresent();
    c.openConfirm();
    c.submit();
    const post = http.expectOne(r => r.url.endsWith('/attendance/sessions') && r.method === 'POST');
    expect(post.request.body.session_date).toBe('2026-12-10');
    expect(post.request.body.timetable_entry_id).toBeUndefined();
  });

  it('shows an access message on 401', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-classes')).flush({ message: 'no' }, { status: 401, statusText: 'Unauthorized' });
    fixture.detectChanges();
    expect(c.forbidden()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('do not have access');
  });
});
