import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { FacultyMyClasses } from './my-classes';
import { FacultyClass, FacultyClassesData } from '../../../core/services/faculty-classes.service';

const cls = (o: Partial<FacultyClass>): FacultyClass => ({
  allocation_id: 1, subject_id: 10, subject_code: 'MCA401', subject_name: 'Database Management', subject_type: 'theory',
  course_id: 1, course_name: 'MCA', department_name: 'CS', semester_id: 4, semester_name: 'IV', section_id: 7, section_name: 'Section A',
  batch_id: null, batch_name: null, academic_year_id: 3, academic_year_name: '2026-2027', status: 'active',
  student_count: 32, sessions_week: 4, weekly_hours: 4, rooms: 'A-204', ...o,
});
const data = (classes: FacultyClass[]): FacultyClassesData => ({
  academic_years: [{ id: 3, name: '2026-2027', is_current: true }], academic_year_id: 3, classes,
  summary: { classes: classes.length, students: 60, subjects: 2, sessions_week: 9 },
});

describe('FacultyMyClasses', () => {
  let fixture: ComponentFixture<FacultyMyClasses>;
  let c: FacultyMyClasses;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FacultyMyClasses],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    fixture = TestBed.createComponent(FacultyMyClasses);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.match(() => true));

  const flush = (classes: FacultyClass[]) => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-classes') && r.method === 'GET').flush({ data: data(classes) });
    fixture.detectChanges();
  };

  it('shows server summary values and selects the first class', () => {
    flush([cls({}), cls({ allocation_id: 2, subject_code: 'MCA451', subject_name: 'DBMS Lab', subject_type: 'practical', batch_id: 9, batch_name: 'Lab Batch 1' })]);
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Unique Assigned Students');
    expect(text).toContain('60');
    expect(c.selId()).toBe(1);
  });

  it('splits theory and practical/lab classes into tabs', () => {
    flush([cls({}), cls({ allocation_id: 2, subject_type: 'practical', batch_id: 9, batch_name: 'Lab Batch 1' })]);
    expect(c.tabCount('theory')).toBe(1);
    expect(c.tabCount('practical')).toBe(1);
    c.tab.set('practical');
    expect(c.filtered().map(x => x.allocation_id)).toEqual([2]);
  });

  it('filters by program and search, and clears filters', () => {
    flush([cls({}), cls({ allocation_id: 2, course_name: 'B.Tech', subject_name: 'Web Tech', subject_code: 'BT402' })]);
    c.setFilter('program', 'B.Tech');
    expect(c.filtered().length).toBe(1);
    c.clearFilters();
    c.search.set('mca401');
    expect(c.filtered().map(x => x.allocation_id)).toEqual([1]);
  });

  it('labels sections without doubling the prefix and shows lab batches', () => {
    expect(c.placement(cls({ section_name: 'Section A' }))).toBe('Section A');
    expect(c.placement(cls({ section_name: 'A' }))).toBe('Section A');
    expect(c.placement(cls({ batch_id: 9, batch_name: 'Lab Batch 2' }))).toBe('Lab Batch 2');
    expect(c.semLabel(cls({ semester_name: 'B.tech CE Sem-1' }))).toBe('B.tech CE Sem-1');
  });

  it('loads the roster of the chosen class from its own endpoint', () => {
    flush([cls({ allocation_id: 5 })]);
    c.openRoster(c.classes()[0]);
    const req = http.expectOne(r => r.url.endsWith('/faculty-classes/5/roster'));
    req.flush({ data: { minimum_attendance: 75, students: [{ id: 1, enrollment_no: 'E1', full_name: 'Asha', attendance: null, status: 'no_records' }] } });
    expect(c.roster()?.students.length).toBe(1);
    c.rosterSearch.set('zzz');
    expect(c.rosterRows().length).toBe(0);
  });

  it('shows an empty state when nothing is allocated', () => {
    flush([]);
    expect(fixture.nativeElement.textContent).toContain('No classes allocated');
  });

  it('shows an access message on 403 and a retryable error on 500', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-classes')).flush({ message: 'no' }, { status: 403, statusText: 'Forbidden' });
    expect(c.forbidden()).toBe(true);
    c.load();
    http.expectOne(r => r.url.endsWith('/faculty-classes')).flush({ message: 'boom' }, { status: 500, statusText: 'x' });
    expect(c.error()).toBe('boom');
  });
});
