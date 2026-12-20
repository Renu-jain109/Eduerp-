import { provideRouter } from '@angular/router';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Departments } from './departments';

describe('Departments', () => {
  let component: Departments;
  let fixture: ComponentFixture<Departments>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
      imports: [Departments],
    }).compileComponents();

    fixture = TestBed.createComponent(Departments);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
  it('supports a searchable eligible HOD selection and an unassigned new department', () => {
    const http = TestBed.inject(HttpTestingController); fixture.detectChanges();
    http.match(() => true).forEach(request => request.flush({ success:true, data:[], pagination:{page:1,total:0,totalPages:0} }));
    const dialog = fixture.nativeElement.querySelector('.department-dialog') as HTMLDialogElement; dialog.showModal = vi.fn();
    component.open(); fixture.detectChanges();
    expect((dialog.querySelector('#department-hod') as HTMLSelectElement).disabled).toBe(false);
    expect(dialog.textContent).toContain('Not Assigned');
    expect(dialog.textContent).not.toContain('Available after creation');
    component.open({id:7,code:'CS',name:'Computer Science',status:'active'}); fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty') && r.params.get('department_id') === '7').flush({success:true,data:[{id:1,full_name:'A Person',faculty_code:'FAC-A'},{id:2,full_name:'B Person',faculty_code:'FAC-B'}],pagination:{page:1,totalPages:1}});
    component.hodSearch.set('FAC-B'); fixture.detectChanges();
    expect(component.filteredHods().map(f => f.id)).toEqual([2]);
    http.verify();
  });
  it('loads department-specific counts for the details popup', () => {
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.match(() => true).forEach(request => request.flush({ success: true, data: [], pagination: { page: 1, total: 0, totalPages: 0 } }));
    const dialog = fixture.nativeElement.querySelector('.department-dialog') as HTMLDialogElement;
    dialog.showModal = vi.fn();
    component.open({ id: 7, code: 'CS', name: 'Computer Science', status: 'active', course_count: 3 }, true);
    const faculty = http.expectOne(r => r.url.endsWith('/faculty') && r.params.get('department_id') === '7');
    const students = http.expectOne(r => r.url.endsWith('/students') && r.params.get('department_id') === '7');
    faculty.flush({ success: true, data: [], pagination: { total: 4 } });
    students.flush({ success: true, data: [], pagination: { total: 12 } });
    fixture.detectChanges();
    expect(component.detailCounts()).toEqual({ faculty: 4, students: 12 });
    expect(dialog.textContent).toContain('Computer Science');
    expect(dialog.textContent).toContain('12');
    http.verify();
  });
  it('shows the updated grid and card views using department records', () => {
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.match(() => true).forEach(request => request.flush({ success: true, data: [{ id: 7, code: 'CS', name: 'Computer Science', status: 'active', hod_name: 'Faculty Member', course_count: 3 }], pagination: { page: 1, total: 1, totalPages: 1 } }));
    http.expectOne(r => r.url.endsWith('/faculty')).flush({ success: true, data: [], pagination: { total: 4 } });
    http.expectOne(r => r.url.endsWith('/students')).flush({ success: true, data: [], pagination: { total: 12 } });
    http.expectOne(r => r.url.endsWith('/courses')).flush({ success: true, data: [{ id: 1, code: 'BCA', name: 'BCA' }], pagination: { total: 3 } });
    component.directoryView.set('grid'); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.grid-record-content').textContent).toContain('Computer Science');
    expect(fixture.nativeElement.querySelector('.grid-hod').textContent).toContain('Faculty Member');
    expect(fixture.nativeElement.querySelector('button[aria-label="View Computer Science"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('button[aria-label="Edit Computer Science"]')).not.toBeNull();
    component.directoryView.set('card'); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.department-wide-card').textContent).toContain('Computer Science');
    expect(fixture.nativeElement.querySelector('.wide-stats').textContent).toContain('3');
    expect(fixture.nativeElement.querySelector('.wide-stats').textContent).toContain('12');
    expect(fixture.nativeElement.querySelector('.wide-related').textContent).toContain('BCA');
    http.verify();
  });
});
