import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MySubjects } from './my-subjects';

const subject = (o: Record<string, unknown>) => ({
  allocation_id: 1, subject_name: 'DBMS', subject_code: 'MCA401', subject_type: 'theory', semester_name: 'Semester IV',
  section_name: 'Section A', batch_name: null, total_units: 4, completed_units: 3, completion_pct: 75, ...o,
}) as any;

describe('MySubjects', () => {
  let component: MySubjects;
  let fixture: ComponentFixture<MySubjects>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MySubjects],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    fixture = TestBed.createComponent(MySubjects);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.match(() => true));

  it('should create', () => expect(component).toBeTruthy());

  it('starts on My Subjects and can switch to Syllabus', () => {
    expect(component.tab()).toBe('subjects');
    component.setTab('syllabus');
    expect(component.tab()).toBe('syllabus');
  });

  it('computes KPI cards from allocations only', () => {
    component.subjects.set([subject({ total_units: 4, completed_units: 3 }), subject({ allocation_id: 2, total_units: 4, completed_units: 1 })]);
    expect(component.totalUnits()).toBe(8);
    expect(component.completedUnits()).toBe(4);
    expect(component.coverage()).toBe(50);
  });

  it('shows 0% coverage with no subjects', () => {
    component.subjects.set([]);
    expect(component.coverage()).toBe(0);
  });

  it('filters by name or code', () => {
    component.subjects.set([subject({}), subject({ allocation_id: 2, subject_name: 'Web Technologies', subject_code: 'MCA402' })]);
    component.onSearch('mca402');
    expect(component.filtered().length).toBe(1);
    component.onSearch('database');
    expect(component.filtered().length).toBe(0);
  });

  it('labels lab allocations by batch and others by section', () => {
    expect(component.facultyRole(subject({ subject_type: 'practical' }))).toBe('Lab Faculty');
    expect(component.placement(subject({ subject_type: 'practical', batch_name: 'Lab Batch 1' }))).toBe('Lab Batch 1');
    expect(component.placement(subject({}))).toBe('Section A');
    expect(component.semesterLabel(subject({ semester_name: 'B.tech CE Sem-1' }))).toBe('B.tech CE Sem-1');
  });

  it('View Syllabus selects the subject and opens the Syllabus tab', () => {
    const s = subject({ allocation_id: 7 });
    component.subjects.set([s]);
    component.viewSyllabus(s);
    expect(component.selId()).toBe(7);
    expect(component.tab()).toBe('syllabus');
  });
});
