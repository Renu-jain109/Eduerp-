import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { EMPTY, expand, reduce } from 'rxjs';
import { TimetableEntry, TimetablePeriod, TimetableService } from '../../core/services/timetable.service';
import { SubjectAllocationService, Allocation } from '../../core/services/subject-allocation.service';
import { FacultyService } from '../../core/services/faculty.service';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { Faculty } from '../../core/models/faculty.model';
@Component({ selector: 'app-timetable', imports: [CommonModule, ReactiveFormsModule], templateUrl: './timetable.html', styleUrl: './timetable.css' })
export class Timetable {
  private readonly yearContext = inject(AcademicYearService);
  private readonly api=inject(TimetableService);private readonly allocationsApi=inject(SubjectAllocationService);
  private readonly facultyApi=inject(FacultyService);private loadSequence=0;private facultySequence=0;private periodSequence=0;
  readonly editing=signal<TimetableEntry|null>(null);readonly showArchived=signal(false);readonly view = signal<'weekly' | 'faculty' | 'class'>('weekly'); readonly week = signal(this.monday(new Date()));
  readonly periods=signal<TimetablePeriod[]>([]); readonly periodError=signal(''); readonly periodSaving=signal(false); readonly periodYear=signal('');
  readonly periodLoading=signal(false); readonly periodLoaded=signal(false); readonly periodYearsLoading=signal(false); readonly periodYears=signal<{id:number;name:string}[]>([]);
  readonly days = computed(() => Array.from({length:7},(_,i)=>{const d=new Date(this.week());d.setDate(d.getDate()+i);return d;}));
  readonly endOfWeek = computed(()=>{const d=new Date(this.week());d.setDate(d.getDate()+6);return d;});
  readonly items=signal<TimetableEntry[]>([]);readonly allocations=signal<Allocation[]>([]);readonly loading=signal(true);readonly error=signal('');readonly saveError=signal('');readonly saving=signal(false);readonly filterCourse=signal('');readonly filterSemester=signal('');readonly filterSection=signal('');readonly filterFaculty=signal('');
  readonly allocationsLoading = signal(true);
  readonly allocationsError = signal('');
  readonly filterYear=signal(String(this.yearContext.viewingYearId() ?? ''));readonly filterDepartment=signal('');readonly filterBatch=signal('');readonly facultySearch=signal('');readonly selectedFaculty=signal<Faculty|null>(null);readonly facultyError=signal('');readonly facultyLoading=signal(false);
  readonly filtered=computed(()=>{if(this.view()==='faculty'&&!this.filterFaculty()||this.view()==='class'&&(!this.filterYear()||!this.filterDepartment()||!this.filterCourse()||!this.filterSemester()||!this.filterSection()))return [];return this.items().filter(x=>(!this.filterCourse()||String(x.course_id)===this.filterCourse())&&(!this.filterSemester()||String(x.semester_id)===this.filterSemester())&&(!this.filterSection()||String(x.section_id)===this.filterSection())&&(!this.filterFaculty()||String(x.faculty_id)===this.filterFaculty())&&(!this.filterYear()||String(x.academic_year_id)===this.filterYear())&&(!this.filterBatch()||String(x.batch_id)===this.filterBatch()));});
  readonly times=computed(()=>[...new Set(this.visibleSessions().map(x=>`${x.start_time} – ${x.end_time}`))].sort());
  readonly courses=computed(()=>this.options('course_id','course_name'));readonly semesters=computed(()=>this.options('semester_id','semester_name'));readonly sections=computed(()=>this.options('section_id','section_name'));readonly faculty=computed(()=>this.options('faculty_id','faculty_name'));
  readonly classYears=computed(()=>this.classOptions('academic_year_id','academic_year_name',0));readonly classDepartments=computed(()=>this.classOptions('department_id','department_name',1));readonly classCourses=computed(()=>this.classOptions('course_id','course_name',2));readonly classSemesters=computed(()=>this.classOptions('semester_id','semester_name',3));readonly classSections=computed(()=>this.classOptions('section_id','section_name',4));readonly classBatches=computed(()=>this.classOptions('batch_id','batch_name',5));readonly matchingFaculty=computed(()=>this.faculty().filter(f=>{const term=this.facultySearch().trim().toLowerCase();return f.name.toLowerCase().includes(term)||this.allocations().some(a=>a.faculty_id===f.id&&a.faculty_code.toLowerCase().includes(term));}));
  readonly form;
  constructor(fb: FormBuilder) {
    this.yearContext.onViewingYearChange(year => this.setClassFilter(0, String(year ?? '')));
    this.form = fb.nonNullable.group({
      course: ['', Validators.required], semester: ['', Validators.required], section: ['', Validators.required],
      allocation: ['', Validators.required], sessionType: ['theory', Validators.required], day: ['', Validators.required],
      start: ['', Validators.required], end: ['', Validators.required], room: ['', Validators.required],
      notes: [''], effectiveFrom: ['', Validators.required], effectiveTo: [''],
    });
    this.form.controls.course.valueChanges.subscribe(() => this.form.patchValue({ semester: '', section: '', allocation: '' }, { emitEvent: false }));
    this.form.controls.semester.valueChanges.subscribe(() => this.form.patchValue({ section: '', allocation: '' }, { emitEvent: false }));
    this.form.controls.section.valueChanges.subscribe(() => this.form.patchValue({ allocation: '' }, { emitEvent: false }));
    this.load();
  }
  private options(id:'course_id'|'semester_id'|'section_id'|'faculty_id',name:'course_name'|'semester_name'|'section_name'|'faculty_name'){return [...new Map(this.allocations().map(x=>[x[id],{id:x[id],name:x[name]}])).values()];}
  private classOptions(id:'academic_year_id'|'department_id'|'course_id'|'semester_id'|'section_id'|'batch_id',name:'academic_year_name'|'department_name'|'course_name'|'semester_name'|'section_name'|'batch_name',level:number){const keys=['academic_year_id','department_id','course_id','semester_id','section_id'] as const;const values=[this.filterYear(),this.filterDepartment(),this.filterCourse(),this.filterSemester(),this.filterSection()];return [...new Map(this.allocations().filter(a=>keys.every((k,i)=>i>=level||!values[i]||String(a[k])===values[i])).filter(a=>a[id]!==null&&a[name]!==null).map(a=>[a[id],{id:a[id]!,name:a[name]!}])).values()];}
  setView(view:'weekly'|'faculty'|'class'){this.clearFilters();this.filterYear.set(String(this.yearContext.viewingYearId() ?? ''));this.view.set(view);}
  setClassFilter(level:number,value:string){const filters=[this.filterYear,this.filterDepartment,this.filterCourse,this.filterSemester,this.filterSection,this.filterBatch];filters.forEach((f,i)=>{if(i===level)f.set(value);else if(i>level)f.set('');});}
  selectFaculty(value:string){this.filterFaculty.set(value);this.selectedFaculty.set(null);this.facultyError.set('');const seq=++this.facultySequence;if(!value){this.facultyLoading.set(false);return;}this.facultyLoading.set(true);this.facultyApi.get(Number(value)).subscribe({next:r=>{if(seq===this.facultySequence){this.selectedFaculty.set(r.data);this.facultyLoading.set(false);}},error:()=>{if(seq===this.facultySequence){this.facultyError.set('Faculty details are unavailable.');this.facultyLoading.set(false);}}});}
  classLabel(){return this.classSections().find(x=>String(x.id)===this.filterSection())?.name||'';}
    optionName(list:ReadonlyArray<{id:number|string;name:string}>|null|undefined,id:string|number|null|undefined){const value=String(id??'');return value?(list??[]).find(x=>String(x.id)===value)?.name??'':'';}
    classTrail():{label:string;value:string}[]{return [{label:'Year',value:this.optionName(this.classYears(),this.filterYear())},{label:'Department',value:this.optionName(this.classDepartments(),this.filterDepartment())},{label:'Course',value:this.optionName(this.classCourses(),this.filterCourse())},{label:'Semester',value:this.optionName(this.classSemesters(),this.filterSemester())},{label:'Section',value:this.optionName(this.classSections(),this.filterSection())},{label:'Batch',value:this.optionName(this.classBatches(),this.filterBatch())}].filter(x=>x.value);}
  classDescription(){const selected=this.allocations().find(a=>String(a.academic_year_id)===this.filterYear()&&String(a.department_id)===this.filterDepartment()&&String(a.course_id)===this.filterCourse()&&String(a.semester_id)===this.filterSemester()&&String(a.section_id)===this.filterSection());return selected?[selected.academic_year_name,selected.department_name,selected.course_name,selected.semester_name].join(' · '):'';}
  hours(){return this.visibleSessions().reduce((sum,x)=>{const [sh,sm]=x.start_time.split(':').map(Number),[eh,em]=x.end_time.split(':').map(Number);return sum+Math.max(0,(eh*60+em)-(sh*60+sm));},0)/60;}
  distinct(field:'subject_id'|'faculty_id'){return new Set(this.visibleSessions().map(x=>x[field])).size;}
  distinctSections(){return new Set(this.visibleSessions().map(x=>x.section_id)).size;}
  private formAllocations(level: 'course' | 'semester' | 'section') {
    const { course, semester, section } = this.form.getRawValue();
    return this.allocations().filter(a => String(a.course_id) === String(course) &&
      (level === 'course' || String(a.semester_id) === String(semester)) &&
      (level !== 'section' || String(a.section_id) === String(section)));
  }
  formSemesters() {
    return [...new Map(this.formAllocations('course').map(a => [a.semester_id, { id: a.semester_id, name: a.semester_name }])).values()];
  }
  formSections() {
    // A section belongs to one academic year. The calendar's viewing year only filters the calendar.
    return [...new Map(this.formAllocations('semester').map(a => [a.section_id, { id: a.section_id, name: a.section_name, year: a.academic_year_name }])).values()];
  }
  matchingAllocations() { return this.formAllocations('section'); }
  load() {
    const seq = ++this.loadSequence;
    this.loading.set(true);
    this.error.set('');
    this.allocationsLoading.set(true);
    this.allocationsError.set('');
    const getPage = (page: number) => this.allocationsApi.list({ status: 'active', page, limit: 100 });
    getPage(1).pipe(
      expand(r => r.pagination.page < r.pagination.totalPages ? getPage(r.pagination.page + 1) : EMPTY),
      reduce((all: Allocation[], r) => all.concat(r.data), []),
    ).subscribe({
      next: rows => {
        if (seq !== this.loadSequence) return;
        this.allocations.set(rows);
        this.allocationsLoading.set(false);
      },
      error: () => {
        if (seq !== this.loadSequence) return;
        this.allocations.set([]);
        this.allocationsError.set('Could not load active subject allocations. Please retry.');
        this.allocationsLoading.set(false);
      },
    });
    this.api.list({ week_start: this.dateString(this.week()), week_end: this.dateString(this.endOfWeek()), status: this.showArchived() ? 'inactive' : 'active' }).subscribe({
      next: r => {
        if (seq !== this.loadSequence) return;
        this.items.set(r.data);
        this.loading.set(false);
      },
      error: () => {
        if (seq !== this.loadSequence) return;
        this.items.set([]);
        this.error.set('Could not load the timetable. Please retry.');
        this.loading.set(false);
      },
    });
  }
  private monday(v:Date){const d=new Date(v.getFullYear(),v.getMonth(),v.getDate());d.setDate(d.getDate()-(d.getDay()+6)%7);return d;}moveWeek(n:number){const d=new Date(this.week());d.setDate(d.getDate()+n*7);this.week.set(d);this.load();}today(){this.week.set(this.monday(new Date()));this.load();}
  private dateString(d:Date){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
  clearFilters(){this.filterCourse.set('');this.filterSemester.set('');this.filterSection.set('');this.filterFaculty.set('');this.filterYear.set('');this.filterDepartment.set('');this.filterBatch.set('');this.facultySearch.set('');this.selectedFaculty.set(null);this.facultyError.set('');++this.facultySequence;this.facultyLoading.set(false);}
  open(d:HTMLDialogElement){this.editing.set(null);this.saveError.set('');this.form.reset({course:'',semester:'',section:'',allocation:'',sessionType:'theory',day:'',start:'',end:'',room:'',notes:'',effectiveFrom:this.dateString(this.week()),effectiveTo:''});d.showModal();}
  save(d: HTMLDialogElement) {
    if (this.saving() || this.allocationsLoading() || this.allocationsError()) return;
    this.form.markAllAsTouched();
    this.saveError.set('');
    const v = this.form.getRawValue();
    if (!v.course || !v.semester || !v.section) { this.saveError.set('Select a course, semester and section.'); return; }
    if (!this.matchingAllocations().some(a => String(a.id) === String(v.allocation))) {
      this.saveError.set('Select an active subject allocation for this section.'); return;
    }
    if (this.form.invalid || !v.room.trim()) { this.saveError.set('Enter a session type, day, start and end times, effective start date and room or lab.'); return; }
    if (v.end <= v.start) { this.saveError.set('End time must be after start time.'); return; }
    if (v.effectiveTo && v.effectiveTo < v.effectiveFrom) { this.saveError.set('Effective end date must be on or after the start date.'); return; }
    const input = {
      allocation_id: Number(v.allocation), weekday: Number(v.day), start_time: v.start, end_time: v.end,
      room: v.room.trim(), session_type: v.sessionType, notes: v.notes, effective_from: v.effectiveFrom, effective_to: v.effectiveTo || null,
    };
    const editing = this.editing();
    this.saving.set(true);
    (editing ? this.api.update(editing.id, input) : this.api.create({ ...input, publication_status: 'draft' })).subscribe({
      next: () => { this.saving.set(false); d.close(); this.load(); },
      error: e => { this.saving.set(false); this.saveError.set(e.error?.message || 'Unable to save session.'); },
    });
  }
  publish(item:TimetableEntry){this.api.status(item.id,'publish').subscribe({next:()=>this.load(),error:e=>this.error.set(e.error?.message||'Unable to publish schedule.')});}
  openPeriods(dialog:HTMLDialogElement){++this.periodSequence;this.periodError.set('');this.periods.set([]);this.periodYear.set('');this.periodLoading.set(false);this.periodLoaded.set(false);this.periodYears.set([]);this.periodYearsLoading.set(true);dialog.showModal();const getPage=(page:number)=>this.yearContext.list({page,limit:100});getPage(1).pipe(expand(r=>r.pagination.page<r.pagination.totalPages?getPage(r.pagination.page+1):EMPTY),reduce((all:{id:number;name:string}[],r)=>all.concat(r.data),[])).subscribe({next:years=>{this.periodYears.set(years);this.periodYearsLoading.set(false);const year=this.filterYear()||String(this.yearContext.viewingYearId()??'');this.selectPeriodYear(year);},error:()=>{this.periodYearsLoading.set(false);this.periodError.set('Unable to load academic years. Close and try again.');}});}
  selectPeriodYear(year:string){const seq=++this.periodSequence;this.periodYear.set(year);this.periodLoaded.set(false);this.periods.set([]);this.periodError.set('');if(!year){this.periodLoading.set(false);return;}this.periodLoading.set(true);this.api.periods(Number(year)).subscribe({next:r=>{if(seq!==this.periodSequence)return;this.periods.set(r.data.map(p=>({...p,is_break:Boolean(p.is_break)})));this.periodLoading.set(false);this.periodLoaded.set(true);},error:()=>{if(seq!==this.periodSequence)return;this.periodLoading.set(false);this.periodError.set('Unable to load timetable periods. Please try again.');}});}
  addPeriod(day:string,start:string,end:string,isBreak:boolean){if(!day||!start||!end||start>=end){this.periodError.set('Select a day and valid start and end times.');return;}if(this.periods().some(p=>p.weekday===Number(day)&&start<p.end_time.slice(0,5)&&end>p.start_time.slice(0,5))){this.periodError.set('This time overlaps an existing period on the selected day.');return;}this.periodError.set('');this.periods.update(rows=>[...rows,{weekday:Number(day),start_time:start,end_time:end,is_break:isBreak}]);}
  removePeriod(index:number){this.periods.update(rows=>rows.filter((_,i)=>i!==index));}
  savePeriods(dialog:HTMLDialogElement){if(this.periodSaving()||!this.periodLoaded()||!this.periodYear())return;this.periodSaving.set(true);this.periodError.set('');this.api.setPeriods(Number(this.periodYear()),this.periods()).subscribe({next:()=>{this.periodSaving.set(false);dialog.close();},error:e=>{this.periodSaving.set(false);this.periodError.set(e.error?.message||'Unable to save timetable periods.');}});}
  edit(item:TimetableEntry,d:HTMLDialogElement){this.editing.set(item);this.saveError.set('');this.form.reset({course:String(item.course_id),semester:String(item.semester_id),section:String(item.section_id),allocation:String(item.allocation_id),sessionType:item.session_type,day:String(item.weekday),start:item.start_time,end:item.end_time,room:item.room,notes:item.notes||'',effectiveFrom:this.dateString(this.week()),effectiveTo:item.effective_to||''},{emitEvent:false});d.showModal();}
  changeStatus(item:TimetableEntry){const action=item.status==='active'?'archive':'restore';if(!confirm(`${action==='archive'?'Archive':'Restore'} this schedule?`))return;this.api.status(item.id,action).subscribe({next:()=>this.load(),error:e=>this.error.set(e.error?.message||'Unable to change schedule status.')});}
  subjectCount(){return new Set(this.visibleSessions().map(x=>x.subject_id)).size;}
  visibleSessions(){return this.filtered().filter(x=>{const date=this.dateString(this.days()[x.weekday-1]);return (!x.effective_from||x.effective_from<=date)&&(!x.effective_to||x.effective_to>=date);});}
  count(type:'theory'|'practical'){return this.visibleSessions().filter(x=>x.session_type===type).length;}
  slots(day:number,time:string){const date=this.dateString(this.days()[day-1]);return this.filtered().filter(x=>(!x.effective_from||x.effective_from<=date)&&(!x.effective_to||x.effective_to>=date)&&x.weekday===day&&`${x.start_time} – ${x.end_time}`===time);}
}

