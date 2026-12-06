import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController,provideHttpClientTesting } from '@angular/common/http/testing';
import { Semesters } from './semesters';
import { SuccessToastService } from '../../shared/success-toast';

describe('Semesters',()=>{
 let http:HttpTestingController;const page=(data:unknown[],total=0,limit=10,page=1)=>({success:true,data,pagination:{page,limit,total,totalPages:Math.ceil(total/limit)}});
 const semester={id:2,name:'Semester 1',course_id:1,semester_number:1,start_date:'2026-01-01',end_date:'2026-06-01',status:'active' as const};
 const years=[
   {id:4,name:'Current year',start_date:'2026-01-15',end_date:'2026-09-20',is_current:true},
   {id:5,name:'Next year',start_date:'2027-01-01',end_date:'2027-12-31',is_current:false}
 ];
 beforeEach(()=>{TestBed.configureTestingModule({imports:[Semesters],providers:[provideHttpClient(),provideHttpClientTesting()]});http=TestBed.inject(HttpTestingController);vi.spyOn(TestBed.inject(SuccessToastService),'success').mockImplementation(()=>{});});afterEach(()=>http.verify());
 function flushSummary(){http.expectOne(r=>r.url.endsWith('/semesters/summary')).flush({success:true,data:{totals:{all:2,active:1,inactive:1,linked:1},courses:[{id:1,name:'Course',code:'C',total:2}]}});}
 function setup(){const fixture=TestBed.createComponent(Semesters);fixture.detectChanges();http.expectOne(r=>r.url.endsWith('/semesters')&&r.params.get('limit')==='10').flush(page([]));flushSummary();http.expectOne(r=>r.url.endsWith('/courses')).flush(page([{id:1,name:'Course',code:'C',total_semesters:4,status:'active'}],1,100));fixture.detectChanges();return fixture;}
 it('filters by course and resets server pagination',()=>{const f=setup(),c=f.componentInstance;c.page.set(3);c.parent.set('1');c.apply();const req=http.expectOne(r=>r.url.endsWith('/semesters'));expect(req.request.params.get('courseId')).toBe('1');expect(req.request.params.get('page')).toBe('1');expect(req.request.params.get('limit')).toBe('10');req.flush(page([]));});
 it('selects all courses by default and distinguishes an empty directory from a filtered empty result',()=>{
   const fixture=setup(), component=fixture.componentInstance;
   const host=fixture.nativeElement as HTMLElement;
   expect(host.querySelector('.semester-course-tabs [aria-pressed="true"]')?.textContent).toContain('All Courses & Programs');
   expect(host.querySelector('.semester-course-tabs button:nth-child(2)')?.textContent).toContain('Course');
   expect(host.querySelector('.semester-empty-state')?.textContent).toContain('No semesters yet');
   component.search.set('Missing semester');
   component.apply();
   http.expectOne(r=>r.url.endsWith('/semesters')&&r.params.get('search')==='Missing semester').flush(page([]));
   fixture.detectChanges();
   const empty=host.querySelector('.semester-empty-state')!;
   expect(empty.textContent).toContain('No matching semesters');
   empty.querySelector('button')!.click();
   http.expectOne(r=>r.url.endsWith('/semesters')&&!r.params.has('search')).flush(page([semester],1));
   fixture.detectChanges();
   expect(host.querySelector('.record-row')).toBeTruthy();
 });
 it('rejects semester numbers outside the course limit',()=>{const f=setup(),c=f.componentInstance;c.form.patchValue({name:'Semester',course_id:1,semester_number:5,start_date:'2026-01-01',end_date:'2026-06-01'});c.save();expect(c.formError()).toContain('within its total');http.expectNone(r=>r.method==='POST');});
 it('uses the current academic year, groups records, clips bars and opens semester details',()=>{
   const f=setup(),c=f.componentInstance;
   const second={...semester,id:3,semester_number:2,start_date:'2026-07-15',end_date:'2026-09-30',status:'inactive' as const};
   const records=[semester,second];
   c.items.set(records);
   f.detectChanges();
   const el=f.nativeElement as HTMLElement;
   expect(el.querySelectorAll('.record-row')).toHaveLength(2);
   c.directoryView.set('roadmap');
   f.detectChanges();
   expect(el.querySelectorAll('.semester-card')).toHaveLength(2);
   expect(el.querySelector('.archive')).toBeTruthy();
   expect(el.querySelector('.restore')).toBeTruthy();
   c.setView('timeline');
   http.expectOne(r=>r.url.endsWith('/academic-years')).flush(page(years,2,100));
   const current=http.expectOne(r=>r.url.endsWith('/semesters')&&r.params.get('academicYearId')==='4');
   expect(current.request.params.get('limit')).toBe('10');
   current.flush(page(records,2));
   f.detectChanges();
   expect(el.querySelectorAll('.timeline-months span')).toHaveLength(9);
   expect(el.querySelectorAll('.timeline-group')).toHaveLength(1);
   expect(el.querySelector<HTMLSelectElement>('.timeline-controls select')?.value).toBe('4');
   const bars=el.querySelectorAll<HTMLButtonElement>('.timeline-bar');
   expect(bars).toHaveLength(2);
   expect(bars[1].textContent).toContain('Even semester');
   expect(parseFloat(bars[0].style.left)).toBe(0);
   expect(parseFloat(bars[1].style.left)).toBeCloseTo(100 * (6 + 14 / 31) / 9);
   expect(parseFloat(bars[1].style.left) + parseFloat(bars[1].style.width)).toBeCloseTo(100);
   const dialog=el.querySelector('dialog')!;
   dialog.showModal=vi.fn();
   bars[0].click();
   expect(dialog.showModal).toHaveBeenCalled();
   expect(c.mode()).toBe('view');
   expect(c.selected()?.id).toBe(semester.id);
   expect(c.selected()?.start_date).toBe('2026-01-01');
   f.detectChanges();
   expect(dialog.querySelector('.preview-header h2')?.textContent).toContain(semester.name);
   expect(dialog.querySelector('.preview-window')?.textContent).toContain('01 Jan 2026');
   expect(dialog.querySelector('.preview-curriculum')?.textContent).toContain('Time Elapsed');
   c.moveYear(1);
   http.expectOne(r=>r.url.endsWith('/semesters')&&r.params.get('academicYearId')==='5').flush(page([]));
   f.detectChanges();
   expect(el.querySelectorAll('.timeline-months span')).toHaveLength(12);
   expect(el.querySelector('.timeline-empty')).toBeTruthy();
 });
 it('bounds elapsed time and separates schedule phase from administrative status',()=>{
   const c=setup().componentInstance;
   expect(c.elapsed(semester,Date.UTC(2025,11,31))).toBe(0);
   expect(c.elapsed(semester,Date.UTC(2026,2,17))).toBe(50);
   expect(c.elapsed(semester,Date.UTC(2026,6,1))).toBe(100);
   expect(c.scheduleStatus({...semester,status:'inactive'},Date.UTC(2026,2,17))).toBe('Ongoing');
   expect(c.duration(semester)).toBe(151);
 });
 it('exports all pages with the active directory filters',()=>{
   const c=setup().componentInstance;
   c.setView('timeline');
   http.expectOne(r=>r.url.endsWith('/academic-years')).flush(page(years,2,100));
   http.expectOne(r=>r.url.endsWith('/semesters')&&r.params.get('academicYearId')==='4').flush(page([]));
   c.search.set('Course');
   c.status.set('active');
   c.apply();
   http.expectOne(r=>r.url.endsWith('/semesters')).flush(page([semester],101));
   const create=vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:semester-test');
   const click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
   try {
     c.exportSchedule();
     const first=http.expectOne(r=>r.url.endsWith('/semesters'));
     expect(first.request.params.get('academicYearId')).toBe('4');
     expect(first.request.params.get('search')).toBe('Course');
     expect(first.request.params.get('status')).toBe('active');
     first.flush(page(Array(100).fill(semester),101,100));
     const second=http.expectOne(r=>r.url.endsWith('/semesters')&&r.params.get('page')==='2');
     expect(second.request.params.get('academicYearId')).toBe('4');
     second.flush(page([semester],101,100,2));
     expect(click).toHaveBeenCalledOnce();
     expect(c.exportMessage()).toContain('101');
   } finally {
     create.mockRestore();
     click.mockRestore();
   }
 });
 it('creates a semester using date-only fields and refreshes directory and totals',()=>{const f=setup(),c=f.componentInstance;(f.nativeElement.querySelector('dialog') as HTMLDialogElement).close=vi.fn();c.form.patchValue({name:'Semester',course_id:1,semester_number:1,start_date:'2026-01-01',end_date:'2026-06-01'});c.save();const req=http.expectOne(r=>r.method==='POST'&&r.url.endsWith('/semesters'));expect(req.request.body).toMatchObject({course_id:1,semester_number:1,start_date:'2026-01-01',end_date:'2026-06-01'});req.flush({success:true});http.expectOne(r=>r.url.endsWith('/semesters')&&r.params.get('limit')==='10').flush(page([]));flushSummary();});
 it('requests related subjects with the semester filter',()=>{const f=setup(),c=f.componentInstance;const d=f.nativeElement.querySelector('.related-dialog') as HTMLDialogElement;d.showModal=vi.fn();c.openRelated(semester,'subjects');const req=http.expectOne(r=>r.url.endsWith('/subjects'));expect(req.request.params.get('semester_id')).toBe('2');req.flush(page([]));});
});
