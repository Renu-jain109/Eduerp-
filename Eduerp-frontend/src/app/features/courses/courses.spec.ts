import { provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController,provideHttpClientTesting } from '@angular/common/http/testing';
import { Courses } from './courses';
import { SuccessToastService } from '../../shared/success-toast';

describe('Courses',()=>{
 let http:HttpTestingController;
 const page=(data:unknown[],total=0,limit=10,page=1)=>({success:true,data,pagination:{page,limit,total,totalPages:Math.ceil(total/limit)}});
 beforeEach(()=>{TestBed.configureTestingModule({imports:[Courses],providers: [provideRouter([]), provideHttpClient(),provideHttpClientTesting()]});http=TestBed.inject(HttpTestingController);vi.spyOn(TestBed.inject(SuccessToastService),'success').mockImplementation(()=>{});});
 afterEach(()=>http.verify());
 function setup(){const fixture=TestBed.createComponent(Courses);fixture.detectChanges();http.expectOne(r=>r.url.endsWith('/courses')&&r.params.get('limit')==='10').flush(page([]));for(const status of ['','active','inactive'])http.expectOne(r=>r.url.endsWith('/courses')&&r.params.get('limit')==='1'&&(r.params.get('status')||'')===status).flush(page([],0,1));http.expectOne(r=>r.url.endsWith('/departments')).flush(page([{id:1,name:'Department',code:'D',status:'active'}],1,100));fixture.detectChanges();return fixture;}
 it('uses server-side pagination and filters by department',()=>{const f=setup(),c=f.componentInstance;c.page.set(3);c.parent.set('1');c.apply();const r=http.expectOne(r=>r.url.endsWith('/courses'));expect(r.request.params.get('page')).toBe('1');expect(r.request.params.get('limit')).toBe('10');expect(r.request.params.get('departmentId')).toBe('1');r.flush(page([]));});
 it('validates the course form and sends the existing create contract',()=>{const f=setup(),c=f.componentInstance;c.form.patchValue({code:'C1',name:'Course',department_id:1,degree_type:'master',duration_years:2,total_semesters:4});(f.nativeElement.querySelector('.course-dialog') as HTMLDialogElement).close=vi.fn();c.save();const r=http.expectOne(r=>r.method==='POST'&&r.url.endsWith('/courses'));expect(r.request.body).toMatchObject({department_id:1,degree_type:'master',duration_years:2,total_semesters:4});r.flush({success:true});http.expectOne(r=>r.url.endsWith('/courses')&&r.params.get('limit')==='10').flush(page([]));for(const status of ['','active','inactive'])http.expectOne(r=>r.url.endsWith('/courses')&&r.params.get('limit')==='1'&&(r.params.get('status')||'')===status).flush(page([],0,1));});
 it('opens related subject records with the course filter',()=>{const f=setup(),c=f.componentInstance;const dialog=f.nativeElement.querySelector('.related-dialog') as HTMLDialogElement;dialog.showModal=vi.fn();c.openRelated({id:2,code:'C',name:'Course',department_id:1,degree_type:'master',duration_years:2,total_semesters:4,status:'active'},'subjects');const r=http.expectOne(r=>r.url.endsWith('/subjects'));expect(r.request.params.get('course_id')).toBe('2');r.flush(page([]));});
});
