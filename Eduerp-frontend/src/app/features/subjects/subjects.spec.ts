import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController,provideHttpClientTesting } from '@angular/common/http/testing';
import { Subjects } from './subjects';
import { SuccessToastService } from '../../shared/success-toast';

describe('Subjects',()=>{
 let http:HttpTestingController;const page=(data:unknown[],total=0,limit=10,page=1)=>({success:true,data,pagination:{page,limit,total,totalPages:Math.ceil(total/limit)}});
 const subject={id:2,code:'S1',name:'Subject',department_id:1,credits:4,subject_type:'theory' as const,status:'active' as const};
 beforeEach(()=>{TestBed.configureTestingModule({imports:[Subjects],providers:[provideHttpClient(),provideHttpClientTesting()]});http=TestBed.inject(HttpTestingController);vi.spyOn(TestBed.inject(SuccessToastService),'success').mockImplementation(()=>{});});afterEach(()=>http.verify());
 function setup(){const f=TestBed.createComponent(Subjects);f.detectChanges();http.expectOne(r=>r.url.endsWith('/subjects')&&r.params.get('limit')==='10').flush(page([]));for(const status of ['','active','inactive'])http.expectOne(r=>r.url.endsWith('/subjects')&&r.params.get('limit')==='1'&&(r.params.get('status')||'')===status).flush(page([],0,1));http.expectOne(r=>r.url.endsWith('/subjects')&&r.params.get('limit')==='100').flush(page([subject],1,100));for(const resource of ['departments','courses','semesters'])http.expectOne(r=>r.url.endsWith('/'+resource)).flush(page([],0,100));f.detectChanges();return f;}
 it('filters curriculum and resets server pagination',()=>{const f=setup(),c=f.componentInstance;c.page.set(3);c.courseFilter.set('4');c.semesterFilter.set('5');c.apply();const req=http.expectOne(r=>r.url.endsWith('/subjects'));expect(req.request.params.get('course_id')).toBe('4');expect(req.request.params.get('semester_id')).toBe('5');expect(req.request.params.get('page')).toBe('1');expect(req.request.params.get('limit')).toBe('10');req.flush(page([]));});
 it('creates a subject and refreshes directory and summary',()=>{const f=setup(),c=f.componentInstance;(f.nativeElement.querySelector('dialog') as HTMLDialogElement).close=vi.fn();c.form.patchValue({name:subject.name,code:subject.code,department_id:1,credits:4});c.save();const req=http.expectOne(r=>r.method==='POST'&&r.url.endsWith('/subjects'));expect(req.request.body).toMatchObject({code:'S1',department_id:1,credits:4});req.flush({success:true});http.expectOne(r=>r.url.endsWith('/subjects')&&r.params.get('limit')==='10').flush(page([]));for(const status of ['','active','inactive'])http.expectOne(r=>r.url.endsWith('/subjects')&&r.params.get('limit')==='1'&&(r.params.get('status')||'')===status).flush(page([],0,1));http.expectOne(r=>r.url.endsWith('/subjects')&&r.params.get('limit')==='100').flush(page([subject],1,100));});
 it('loads curriculum mappings for the selected subject',()=>{const f=setup(),c=f.componentInstance;const dialog=f.nativeElement.querySelectorAll('dialog')[3] as HTMLDialogElement;dialog.showModal=vi.fn();c.openCurriculum(subject);const req=http.expectOne(r=>r.url.endsWith('/subjects/2'));req.flush({success:true,data:{...subject,mappings:[]}});expect(c.selected()?.id).toBe(2);});
 it('renders all three views and shows bulk controls when appropriate',()=>{const f=setup(),c=f.componentInstance;c.items.set([subject]);f.detectChanges();const el=f.nativeElement as HTMLElement;expect(el.querySelectorAll('.record-row').length).toBe(1);c.directoryView.set('grid');f.detectChanges();expect(el.querySelector('.bulk-toolbar')).toBeTruthy();c.directoryView.set('card');f.detectChanges();expect(el.querySelector('.semester-card')).toBeTruthy();expect(el.querySelector('.bulk-toolbar')).toBeNull();});

 it('shows real mapped course, semester, classification and catalog credits in the matrix', () => {
   const fixture = setup();
   const component = fixture.componentInstance;
   component.courses.set([{id: 4, name: 'Computer Applications', code: 'MCA', status: 'active'}]);
   component.semesters.set([{id: 5, name: 'Sem 4', status: 'active', course_id: 4}]);
   component.classificationFilter.set('Elective');
   component.apply();
   http.expectOne(r => r.url.endsWith('/subjects') && r.params.get('limit') === '100').flush(page([subject], 1, 100));
   http.expectOne(r => r.url.endsWith('/subjects/2')).flush({
     success: true,
     data: {...subject, mappings: [{id: 1, course_id: 4, semester_id: 5, is_elective: 1, status: 'active'}]},
   });
   fixture.detectChanges();
   const row = (fixture.nativeElement as HTMLElement).querySelector('.record-row')?.textContent;
   expect(row).toContain('MCA');
   expect(row).toContain('Sem 4');
   expect(row).toContain('Elective');
   expect(component.totalCredits()).toBe(4);
 });
});
