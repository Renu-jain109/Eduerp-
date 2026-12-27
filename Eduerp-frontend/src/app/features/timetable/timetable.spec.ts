import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Timetable } from './timetable';
import { TimetableEntry } from '../../core/services/timetable.service';
describe('Timetable',()=>{let component:Timetable;let http:HttpTestingController;
 beforeEach(()=>{TestBed.configureTestingModule({imports:[Timetable],providers:[provideHttpClient(),provideHttpClientTesting()]});http=TestBed.inject(HttpTestingController);component=TestBed.createComponent(Timetable).componentInstance;http.expectOne(r=>r.url.endsWith('/timetable')).flush({success:true,data:[]});http.expectOne(r=>r.url.endsWith('/subject-allocations')).flush({success:true,data:[],pagination:{page:1,totalPages:0}});});
 afterEach(()=>http.verify());
 it('shows zero totals for an empty successful week',()=>{expect(component.visibleSessions().length).toBe(0);expect(component.count('theory')).toBe(0);expect(component.hours()).toBe(0);});
 it('filters faculty and calculates workload from visible sessions',()=>{component.view.set('faculty');component.items.set([{id:1,faculty_id:2,weekday:1,start_time:'09:00',end_time:'10:30',session_type:'theory',effective_from:null,effective_to:null},{id:2,faculty_id:3,weekday:1,start_time:'09:00',end_time:'10:00',session_type:'practical',effective_from:null,effective_to:null}] as TimetableEntry[]);expect(component.visibleSessions().length).toBe(0);component.filterFaculty.set('2');expect(component.visibleSessions().length).toBe(1);expect(component.hours()).toBe(1.5);expect(component.count('theory')).toBe(1);});
 it('keeps multiple sessions in the same time slot',()=>{component.items.set([{id:1,weekday:1,start_time:'09:00',end_time:'10:00',effective_from:null,effective_to:null},{id:2,weekday:1,start_time:'09:00',end_time:'10:00',effective_from:null,effective_to:null}] as TimetableEntry[]);expect(component.slots(1,'09:00 – 10:00').length).toBe(2);});
 it('keeps active allocations usable when the calendar fails or is viewing a different year', () => {
  component.filterYear.set('1');
  component.load();
  http.expectOne(r => r.url.endsWith('/timetable')).flush(null, { status: 500, statusText: 'Error' });
  const request = http.expectOne(r => r.url.endsWith('/subject-allocations'));
  expect(request.request.params.get('status')).toBe('active');
  expect(request.request.params.has('academic_year_id')).toBe(false);
  request.flush({
   success: true,
   data: [{ id: 25, course_id: 2, semester_id: 3, section_id: 4, academic_year_id: 5, academic_year_name: 'DEMO-AY-2026-27',
    subject_name: 'Demo Subject 1', faculty_name: 'Riddhima', section_name: 'DEMO-SEC-1-1', status: 'active' }],
   pagination: { page: 1, limit: 100, total: 1, totalPages: 1 },
  });
  component.form.controls.course.setValue('2');
  component.form.controls.semester.setValue('3');
  expect(component.formSections()).toEqual([{ id: 4, name: 'DEMO-SEC-1-1', year: 'DEMO-AY-2026-27' }]);
  component.form.controls.section.setValue('4');
  expect(component.matchingAllocations().map(a => a.id)).toEqual([25]);

  component.form.patchValue({ allocation: '25', day: '1', start: '09:00', end: '10:00', effectiveFrom: '2026-12-21' });
  const dialog = document.createElement('dialog');
  component.save(dialog);
  expect(component.saveError()).toContain('room or lab');
  http.expectNone(r => r.method === 'POST');
  component.form.controls.room.setValue('Lab 1');
  component.save(dialog);
  const save = http.expectOne(r => r.url.endsWith('/timetable') && r.method === 'POST');
  expect(save.request.body).toMatchObject({ allocation_id: 25, publication_status: 'draft' });
  save.flush({ message: 'Schedule conflicts with a faculty member, room, or section.' }, { status: 409, statusText: 'Conflict' });
  expect(component.saveError()).toContain('Schedule conflicts');

  component.form.controls.semester.setValue('99');
  expect(component.form.controls.section.value).toBe('');
  expect(component.form.controls.allocation.value).toBe('');
  expect(component.matchingAllocations()).toEqual([]);
 });
 it('class view shows only the selected class and week, and an empty result when nothing matches',()=>{const entry=(id:number,section:number,extra:Partial<TimetableEntry>={})=>({id,weekday:1,start_time:'09:00',end_time:'10:00',effective_from:null,effective_to:null,academic_year_id:1,course_id:2,semester_id:3,section_id:section,batch_id:null,...extra}) as TimetableEntry;component.items.set([entry(1,10),entry(2,11),entry(3,10,{effective_from:'2999-01-01'}),entry(4,10,{effective_to:'2000-01-01'})]);component.view.set('class');component.setClassFilter(0,'1');component.filterDepartment.set('5');component.filterCourse.set('2');component.filterSemester.set('3');component.filterSection.set('10');expect(component.visibleSessions().map(x=>x.id)).toEqual([1]);component.filterSection.set('99');expect(component.visibleSessions().length).toBe(0);});
});
