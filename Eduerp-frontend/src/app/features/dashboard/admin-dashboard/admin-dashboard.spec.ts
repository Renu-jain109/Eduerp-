import { Type } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { Students } from '../../students/students';
import { Faculty } from '../../faculty/faculty';
import { Departments } from '../../departments/departments';
import { Courses } from '../../courses/courses';
import { Notices } from '../../notices/notices';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from '../../../core/services/auth.service';
import { AdminDashboardComponent } from './admin-dashboard';

describe('AdminDashboardComponent',()=>{
 let http:HttpTestingController;
 beforeEach(()=>{TestBed.configureTestingModule({imports:[AdminDashboardComponent],providers:[provideRouter([]),provideHttpClient(),provideHttpClientTesting(),{provide:AuthService,useValue:{user:signal({id:1,name:'Test Admin',role:'admin'})}}]});http=TestBed.inject(HttpTestingController);});
 afterEach(()=>http.verify());
 const page=(data:unknown[],page:number,totalPages:number)=>({success:true,data,pagination:{page,limit:100,total:2,totalPages}});
 const overview=(id:number,students:number)=>({success:true,data:{counts:{students:{available:true,value:5},faculty:{available:true,value:1},departments:{available:true,value:1},courses:{available:true,value:1}},academicOverview:{activeDepartments:{available:true,value:1}},yearOverview:{year:{id,name:'Year '+id},students,semesters:1,sections:2,batches:3},recentActivities:{available:true,value:[]},recentNotices:{available:true,value:[]}}});
 it('loads every year, selects the current year and refreshes the selected year without changing institutional counts',()=>{const fixture=TestBed.createComponent(AdminDashboardComponent);http.expectOne(r=>r.url.endsWith('/academic-years')&&r.params.get('page')==='1').flush(page([{id:1,name:'Year 1',status:'active',is_current:false}],1,2));http.expectOne(r=>r.url.endsWith('/academic-years')&&r.params.get('page')==='2').flush(page([{id:2,name:'Year 2',status:'active',is_current:true}],2,2));http.expectOne(r=>r.url.endsWith('/dashboard/overview')&&r.params.get('academic_year_id')==='2').flush(overview(2,2));expect(fixture.componentInstance.selectedYearId()).toBe('2');expect(fixture.componentInstance.data()?.yearOverview?.students).toBe(2);fixture.componentInstance.onYearChange('1');http.expectOne(r=>r.url.endsWith('/dashboard/overview')&&r.params.get('academic_year_id')==='1').flush(overview(1,0));expect(fixture.componentInstance.data()?.yearOverview?.students).toBe(0);expect(fixture.componentInstance.data()?.counts.faculty.value).toBe(1);expect(fixture.componentInstance.adminName).toBe('Test Admin');});
 it('ignores stale responses from an earlier year selection',()=>{const fixture=TestBed.createComponent(AdminDashboardComponent);http.expectOne(r=>r.url.endsWith('/academic-years')).flush(page([{id:1,name:'Year 1',status:'active',is_current:true},{id:2,name:'Year 2',status:'active',is_current:false}],1,1));const first=http.expectOne(r=>r.url.endsWith('/dashboard/overview')&&r.params.get('academic_year_id')==='1');fixture.componentInstance.onYearChange('2');http.expectOne(r=>r.url.endsWith('/dashboard/overview')&&r.params.get('academic_year_id')==='2').flush(overview(2,4));first.flush(overview(1,9));expect(fixture.componentInstance.data()?.yearOverview?.students).toBe(4);});
 it('renders historical years and refreshes the overview when the dropdown changes', async () => {
   const fixture = TestBed.createComponent(AdminDashboardComponent);
   fixture.detectChanges();
   const select: HTMLSelectElement = fixture.nativeElement.querySelector('#year');
   await fixture.whenStable();
   expect(select.disabled).toBe(true);
   const request = http.expectOne(r => r.url.endsWith('/academic-years'));
   expect(request.request.params.has('status')).toBe(false);
   request.flush(page([{ id: 1, name: 'Previous year', status: 'inactive', is_current: 0 }, { id: 2, name: 'Current year', status: 'active', is_current: 1 }], 1, 1));
   http.expectOne(r => r.url.endsWith('/dashboard/overview') && r.params.get('academic_year_id') === '2').flush(overview(2, 2));
   fixture.detectChanges();
   await fixture.whenStable();
   fixture.detectChanges();
   expect(select.disabled).toBe(false);
   expect(select.value).toBe('2');
   expect(select.options.length).toBe(3);
   select.value = '1';
   select.dispatchEvent(new Event('change'));
   http.expectOne(r => r.url.endsWith('/dashboard/overview') && r.params.get('academic_year_id') === '1').flush(overview(1, 7));
   expect(fixture.componentInstance.data()?.yearOverview?.students).toBe(7);
 });
 it('shows a retry option if academic years cannot be loaded', () => {
   const fixture = TestBed.createComponent(AdminDashboardComponent);
   http.expectOne(r => r.url.endsWith('/academic-years')).flush({}, { status: 500, statusText: 'Error' });
   http.expectOne(r => r.url.endsWith('/dashboard/overview')).flush(overview(1, 1));
   fixture.detectChanges();
   expect(fixture.nativeElement.querySelector('#year').textContent).toContain('Years unavailable');
   fixture.nativeElement.querySelector('.session button').click();
   http.expectOne(r => r.url.endsWith('/academic-years')).flush(page([], 1, 0));
   http.expectOne(r => r.url.endsWith('/dashboard/overview')).flush(overview(1, 1));
 });
});

// Quick actions use the actual destination dialogs and consume only the action parameter.
describe('Admin dashboard quick actions', () => {
  const params = convertToParamMap({ action: 'create', keep: 'yes' });
  const route = { queryParamMap: of(params), snapshot: { queryParamMap: params } };
  const cases: [string, Type<any>, string, string][] = [
    ['student', Students, 'studentDialog', 'openForm'],
    ['faculty', Faculty, 'formDialog', 'open'],
    ['department', Departments, 'formDialog', 'open'],
    ['course', Courses, 'formDialog', 'open'],
    ['notice', Notices, 'noticeDialog', 'openForm'],
  ];

  it.each(cases)('opens the %s creation dialog and removes the action parameter', async (_name, component, _dialog, method) => {
    const navigate = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({ imports: [component], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: ActivatedRoute, useValue: route }, { provide: Router, useValue: { navigate } }] });
    const fixture = TestBed.createComponent(component);
    const open = vi.spyOn(fixture.componentInstance, method);
    fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    dialog.showModal = vi.fn();
    await Promise.resolve();
    expect(open).toHaveBeenCalledOnce();
    expect(dialog.showModal).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith([], { relativeTo: route, queryParams: { action: null }, queryParamsHandling: 'merge', replaceUrl: true });
    TestBed.inject(HttpTestingController).match(() => true).forEach(request => request.flush({ success: true, data: [], pagination: { page: 1, total: 0, totalPages: 0 } }));
    fixture.destroy();
  });

  it('routes each available button and disables the unavailable examination action', () => {
    TestBed.configureTestingModule({ imports: [AdminDashboardComponent], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: { user: signal(null) } }] });
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(AdminDashboardComponent);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(r => r.url.endsWith('/academic-years')).flush({ success: true, data: [], pagination: { page: 1, totalPages: 0 } });
    http.expectOne(r => r.url.endsWith('/dashboard/overview')).flush({ success: false });
    fixture.detectChanges();
    const buttons = fixture.nativeElement.querySelectorAll('.actions button') as NodeListOf<HTMLButtonElement>;
    const expected = ['students', 'faculty', 'departments', 'courses', 'examinations', 'notices', null];
    buttons.forEach((button, i) => {
      navigate.mockClear();
      button.click();
      if (expected[i]) expect(navigate).toHaveBeenCalledWith(['/admin', expected[i]], expected[i] === 'examinations' ? {} : { queryParams: { action: 'create' } });
      else { expect(button.disabled).toBe(true); expect(navigate).not.toHaveBeenCalled(); }
    });
  });
});
