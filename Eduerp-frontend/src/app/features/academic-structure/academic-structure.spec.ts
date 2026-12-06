import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AcademicStructure } from './academic-structure';
import { SuccessToastService } from '../../shared/success-toast';

describe('Academic structure management', () => {
  let http: HttpTestingController;
  const page = (data: unknown[], total: number, limit: number, number = 1) => ({ success: true, data, pagination: { page: number, limit, total, totalPages: Math.ceil(total / limit) } });
  const dept = { id: 1, code: 'D1', name: 'Department', status: 'active' as const };
  const course = { id: 2, code: 'C1', name: 'Course', status: 'active' as const, department_id: 1, degree_type: 'master', duration_years: 2, total_semesters: 4 };
  beforeEach(async () => { await TestBed.configureTestingModule({ imports: [AcademicStructure], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents(); http = TestBed.inject(HttpTestingController); vi.spyOn(TestBed.inject(SuccessToastService), 'success').mockImplementation(() => {}); });
  afterEach(() => http.verify());
  function setup(kind: 'departments' | 'courses' | 'semesters') {
    const fixture = TestBed.createComponent(AcademicStructure); fixture.componentRef.setInput('kind', kind); fixture.detectChanges();
    const size = 10;
    http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '10').flush(page([], 0, 5));
    for (const status of ['', 'active', 'inactive']) http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '1' && (r.params.get('status') || '') === status).flush(page([], 0, 1));
    if (kind !== 'departments') http.expectOne(r => r.url.endsWith(kind === 'courses' ? '/departments' : '/courses') && r.params.get('limit') === '100').flush(page(kind === 'courses' ? [dept] : [course], 1, 100));
    fixture.detectChanges(); return fixture;
  }
  it('loads related faculty for the selected department and handles paging', () => {
    const fixture = setup('departments'); const c = fixture.componentInstance; const dialog = fixture.nativeElement.querySelector('.related-dialog');
    dialog.showModal = vi.fn(); dialog.close = vi.fn(); c.openRelated(dept, 'faculty');
    let req = http.expectOne(r => r.url.endsWith('/faculty')); expect(req.request.params.get('department_id')).toBe('1'); expect(req.request.params.get('limit')).toBe('10');
    req.flush(page([{id:10,full_name:'Instructor',status:'active'}], 11, 10)); fixture.detectChanges(); expect(dialog.textContent).toContain('Instructor');
    c.moveRelated(1); req = http.expectOne(r => r.url.endsWith('/faculty')); expect(req.request.params.get('page')).toBe('2'); req.flush(page([],11,10,2)); c.closeRelated();
  });
  it('loads course subjects using the course filter and reports failures', () => {
    const fixture=setup('courses');const c=fixture.componentInstance;const dialog=fixture.nativeElement.querySelector('.related-dialog');dialog.showModal=vi.fn();
    c.openRelated(course,'subjects');const req=http.expectOne(r=>r.url.endsWith('/subjects'));expect(req.request.params.get('course_id')).toBe('2');
    req.flush({message:'Unable to load subjects'},{status:500,statusText:'Error'});expect(c.relatedError()).toBe('Unable to load subjects');
  });
  it('offers department grid and card views with status-specific actions', () => {
    const fixture = setup('departments'); fixture.componentInstance.items.set([dept, { ...dept, id: 2, name: 'Archived', status: 'inactive' }]); fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    (host.querySelectorAll('.view-switch button')[1] as HTMLButtonElement).click(); fixture.detectChanges();
    expect(host.querySelectorAll('.department-record').length).toBe(2);
    expect(host.querySelector('.department-record .archive')).toBeTruthy(); expect(host.querySelector('.department-record .restore')).toBeTruthy();
    (host.querySelectorAll('.view-switch button')[2] as HTMLButtonElement).click(); fixture.detectChanges();
    expect(host.querySelector('.semester-views.single-column')).toBeTruthy(); expect(host.querySelectorAll('.department-record .semester-actions').length).toBe(2);
  });
  it('offers course list, grid and card views using the same records and status actions', () => {
    const fixture = setup('courses'); fixture.componentInstance.items.set([course, { ...course, id: 3, name: 'Archived course', status: 'inactive' }]); fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelectorAll('.record-row').length).toBe(2);
    (host.querySelectorAll('.view-switch button')[1] as HTMLButtonElement).click(); fixture.detectChanges();
    expect(host.querySelectorAll('.course-record').length).toBe(2);
    expect(host.querySelector('.course-record .archive')).toBeTruthy(); expect(host.querySelector('.course-record .restore')).toBeTruthy();
    expect(host.querySelector('.course-record')?.textContent).toContain('Department');
    (host.querySelectorAll('.view-switch button')[2] as HTMLButtonElement).click(); fixture.detectChanges();
    expect(host.querySelector('.semester-views.single-column')).toBeTruthy();
    expect(host.querySelectorAll('.course-record .semester-actions').length).toBe(2);
  });
  it('switches semester views while retaining status actions', () => {
    const fixture = setup('semesters');
    fixture.componentInstance.items.set([{ id: 3, name: 'Semester 1', status: 'active', course_id: 2, semester_number: 1, start_date: '2026-01-01', end_date: '2026-06-01' }, { id: 4, name: 'Semester 2', status: 'inactive', course_id: 2 }]);
    fixture.detectChanges(); const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelectorAll('.record-row').length).toBe(2);
    (host.querySelectorAll('.view-switch button')[1] as HTMLButtonElement).click(); fixture.detectChanges();
    expect(host.querySelectorAll('.directory-card').length).toBe(2); expect(host.querySelector('.archive')).toBeTruthy(); expect(host.querySelector('.restore')).toBeTruthy();
    (host.querySelectorAll('.view-switch button')[2] as HTMLButtonElement).click(); fixture.detectChanges(); expect(host.querySelector('.single-column')).toBeTruthy();
  });
  for (const kind of ['departments', 'courses', 'semesters'] as const) {
    it(`shows unavailable after an initial ${kind} summary failure`, () => {
      const fixture = TestBed.createComponent(AcademicStructure); fixture.componentRef.setInput('kind', kind); fixture.detectChanges();
      http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '10').flush(page([], 0, 5));
      for (const status of ['', 'active', 'inactive']) http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '1' && (r.params.get('status') || '') === status).flush({}, { status: 500, statusText: 'Error' });
      if (kind !== 'departments') http.expectOne(r => r.url.endsWith(kind === 'courses' ? '/departments' : '/courses') && r.params.get('limit') === '100').flush(page([], 0, 100));
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.summary').textContent).toContain('Unavailable');
      expect(fixture.componentInstance.summaryError()).toBe(true);
    });
    it(`shows ${kind} summary skeletons and keeps zero values when a refresh fails`, () => {
      const fixture = TestBed.createComponent(AcademicStructure); fixture.componentRef.setInput('kind', kind); fixture.detectChanges();
      expect(fixture.nativeElement.querySelectorAll('.summary .summary-skeleton').length).toBe(3);
      expect(fixture.nativeElement.querySelector('.summary').textContent).not.toContain('Unavailable');
      http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '10').flush(page([], 0, 5));
      for (const status of ['', 'active', 'inactive']) http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '1' && (r.params.get('status') || '') === status).flush(page([], 0, 1));
      if (kind !== 'departments') http.expectOne(r => r.url.endsWith(kind === 'courses' ? '/departments' : '/courses') && r.params.get('limit') === '100').flush(page([], 0, 100));
      fixture.detectChanges(); expect(fixture.componentInstance.totals().all).toBe(0);
      fixture.componentInstance.refreshSummary(); fixture.detectChanges();
      expect(fixture.nativeElement.querySelectorAll('.summary .summary-skeleton').length).toBe(0);
      for (const status of ['', 'active', 'inactive']) {
        const request = http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '1' && (r.params.get('status') || '') === status);
        if (status === '') request.flush({}, { status: 500, statusText: 'Error' }); else request.flush(page([], 0, 1));
      }
      expect(fixture.componentInstance.totals().all).toBe(0);
      expect(fixture.componentInstance.summaryError()).toBe(true);
    });
    it(`shows read-only ${kind} details without form controls`, () => {
      const fixture = setup(kind);
      const item = kind === 'departments' ? dept : kind === 'courses' ? course : { id: 3, name: 'Semester', status: 'active' as const, course_id: 2, semester_number: 1, start_date: '2026-01-01', end_date: '2026-06-01' };
      const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
      dialog.showModal = vi.fn(); fixture.componentInstance.open(item, true); fixture.detectChanges();
      expect(dialog.querySelector('input, select, textarea')).toBeNull();
      expect(dialog.textContent).toContain(item.name);
    });
    it(`requests the configured page size for ${kind} per page and resets filters to page one`, () => {
      const fixture = setup(kind); const component = fixture.componentInstance;
      component.page.set(3); component.status.set('active'); component.apply();
      const request = http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '10');
      expect(request.request.params.get('page')).toBe('1'); expect(request.request.params.get('status')).toBe('active'); request.flush(page([], 0, 5));
    });
    it(`navigates ${kind} pages and resets search and sorting to page one`, () => {
      const fixture = setup(kind); const component = fixture.componentInstance;
      component.load();
      http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '10').flush(page([], 25, 10));
      fixture.detectChanges();
      const footer = fixture.nativeElement.querySelector('.table-footer') as HTMLElement;
      const buttons = footer.querySelectorAll('button');
      expect(footer.textContent).toContain('25 matching record(s)');
      expect(footer.textContent).toContain('Page 1 of 3');
      expect(buttons[0].disabled).toBe(true);
      buttons[1].click();
      let request = http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '10');
      expect(request.request.params.get('page')).toBe('2'); request.flush(page([], 25, 10, 2)); fixture.detectChanges();
      expect(footer.textContent).toContain('Page 2 of 3');
      buttons[0].click(); request = http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '10');
      expect(request.request.params.get('page')).toBe('1'); request.flush(page([], 25, 10));
      component.page.set(3); component.search.set('term'); component.apply();
      request = http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '10');
      expect(request.request.params.get('page')).toBe('1'); expect(request.request.params.get('search')).toBe('term'); request.flush(page([], 25, 10));
      component.page.set(3); component.sort.set('created_at'); component.apply();
      request = http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '10');
      expect(request.request.params.get('page')).toBe('1'); expect(request.request.params.get('sortBy')).toBe('created_at'); request.flush(page([], 25, 10));
    });
    for (const action of ['archive', 'restore'] as const) {
      it(`keeps a valid ${kind} page after ${action}`, () => {
        const fixture = setup(kind); const component = fixture.componentInstance;
        const selected = { ...dept, status: action === 'archive' ? 'active' as const : 'inactive' as const };
        const dialog = fixture.nativeElement.querySelectorAll('dialog')[1]; dialog.showModal = vi.fn(); dialog.close = vi.fn();
        component.page.set(2); component.confirm(selected, action); component.perform();
        http.expectOne(r => r.url.endsWith(action === 'archive' ? `/${kind}/1` : `/${kind}/1/restore`) && r.method === (action === 'archive' ? 'DELETE' : 'POST')).flush({ success: true });
        let request = http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '10');
        expect(request.request.params.get('page')).toBe('2'); request.flush(page([], 5, 5, 2));
        request = http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '10');
        expect(request.request.params.get('page')).toBe('1'); request.flush(page([selected], 5, 5));
        for (const status of ['', 'active', 'inactive']) http.expectOne(r => r.url.endsWith(`/${kind}`) && r.params.get('limit') === '1' && (r.params.get('status') || '') === status).flush(page([], 0, 1));
        expect(component.page()).toBe(1); expect(component.total()).toBe(5);
      });
    }
  }
  it('loads eligible faculty for department HOD editing and sends contact fields', () => {
    const fixture = setup('departments'); const component = fixture.componentInstance; const dialog = fixture.nativeElement.querySelector('dialog'); dialog.showModal = vi.fn(); dialog.close = vi.fn();
    component.open(dept); const faculty = http.expectOne(r => r.url.endsWith('/faculty')); expect(faculty.request.params.get('department_id')).toBe('1'); expect(faculty.request.params.get('status')).toBe('active'); expect(faculty.request.params.get('employment_status')).toBe('active');
    faculty.flush(page([{id:7,full_name:'Faculty',faculty_code:'F7'}],1,100)); component.form.patchValue({hod_faculty_id:7,department_email:'office@example.edu',department_phone:'+91 12345'}); component.save();
    const update=http.expectOne(r=>r.method==='PATCH' && r.url.endsWith('/departments/1')); expect(update.request.body.hod_faculty_id).toBe(7); expect(update.request.body.department_email).toBe('office@example.edu'); update.flush({success:true});
    http.expectOne(r=>r.url.endsWith('/departments') && r.params.get('limit')==='10').flush(page([],0,10)); for(const status of ['','active','inactive'])http.expectOne(r=>r.url.endsWith('/departments') && r.params.get('limit')==='1' && (r.params.get('status')||'')===status).flush(page([],0,1));
  });
  it('creates a department and refreshes directory and summary', () => {
    const fixture = setup('departments'); const component = fixture.componentInstance;
    fixture.nativeElement.querySelector('dialog').close = vi.fn();
    component.form.patchValue({ code: 'D1', name: 'Department' }); component.save();
    const create = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/departments'));
    expect(create.request.body.code).toBe('D1'); create.flush({ success: true });
    http.expectOne(r => r.params.get('limit') === '10').flush(page([dept], 1, 5));
    for (const status of ['', 'active', 'inactive']) http.expectOne(r => r.params.get('limit') === '1' && (r.params.get('status') || '') === status).flush(page([], status === 'inactive' ? 0 : 1, 1));
    expect(component.items()[0].name).toBe('Department');
    expect(TestBed.inject(SuccessToastService).success).toHaveBeenCalledExactlyOnceWith('Department created successfully.');
  });
  it('rejects semester numbers greater than the selected course total', () => {
    const fixture = setup('semesters'); const component = fixture.componentInstance;
    component.form.patchValue({ name: 'Semester', course_id: 2, semester_number: 5, start_date: '2026-01-01', end_date: '2026-06-01' }); component.save();
    expect(component.formError()).toContain('within its total');
    http.expectNone(r => r.method === 'POST');
  });
  it('reports archive conflicts without a success notification', () => {
    const fixture = setup('departments'); const component = fixture.componentInstance;
    const dialog = fixture.nativeElement.querySelectorAll('dialog')[1]; dialog.showModal = vi.fn();
    component.confirm(dept, 'archive'); component.perform();
    http.expectOne(r => r.method === 'DELETE' && r.url.endsWith('/departments/1')).flush({ success: false, message: 'Active courses exist.' }, { status: 409, statusText: 'Conflict' });
    expect(component.formError()).toContain('Active courses exist.');
    expect(TestBed.inject(SuccessToastService).success).not.toHaveBeenCalled();
  });
});
