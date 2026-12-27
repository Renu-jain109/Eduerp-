import { BulkSelection } from '../../shared/bulk-selection';
import { Component, ElementRef, OnInit, ViewChild, inject, signal, computed } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Observable, catchError, expand, forkJoin, from, map, mergeMap, of, reduce, switchMap, toArray } from 'rxjs';
import { API_BASE_URL } from '../../core/api-config';
import { openRecordLink } from '../../core/open-record-link';
import { Subject, SubjectInput, CurriculumMapping } from '../../core/models/subject.model';
import { SubjectService } from '../../core/services/subject.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

type Item=Subject;type Choice={id:number;name:string;status:string;code?:string;course_id?:number};type ChoicePage={success:boolean;data:Choice[];pagination:{page:number;total:number;totalPages:number}};type Page={success:boolean;data:Item[];pagination:{total:number;totalPages:number}};type Result={success:boolean;message:string};
type DirectoryColumn = 'code' | 'name' | 'course' | 'semester' | 'credits' | 'type' | 'classification';
@Component({selector:'app-subjects',imports:[ReactiveFormsModule,SuccessToastComponent],templateUrl:'./subjects.html',styleUrls:['../academic-structure/academic-structure.css', '../academic-structure/academic-cards.css','./subjects.css']})
export class Subjects implements OnInit {
  constructor() {
    openRecordLink(id => this.subjects.get(id), record => this.open(record, true), message => this.error.set(message));
  }
  readonly bulk = new BulkSelection();
 @ViewChild('formDialog') formDialog?:ElementRef<HTMLDialogElement>;@ViewChild('confirmDialog') confirmDialog?:ElementRef<HTMLDialogElement>;@ViewChild('curriculumDialog') curriculumDialog?:ElementRef<HTMLDialogElement>;@ViewChild('mappingConfirmDialog') mappingConfirmDialog?:ElementRef<HTMLDialogElement>;
 @ViewChild('bulkMappingDialog') bulkMappingDialog?:ElementRef<HTMLDialogElement>;
 private readonly http=inject(HttpClient);private readonly fb=inject(FormBuilder);private readonly subjects=inject(SubjectService);private readonly toast=inject(SuccessToastService);
 readonly directoryView=signal<'list'|'grid'|'card'>('list');readonly items=signal<Item[]>([]);readonly departments=signal<Choice[]>([]);readonly courses=signal<Choice[]>([]);readonly semesters=signal<Choice[]>([]);readonly choicesError=signal('');readonly error=signal('');readonly formError=signal('');readonly loading=signal(false);readonly saving=signal(false);readonly detailLoading=signal(false);
 readonly totals=signal<{all:number|null;active:number|null;inactive:number|null}>({all:null,active:null,inactive:null});readonly summaryLoading=signal(true);readonly summaryError=signal(false);readonly search=signal('');readonly status=signal('');readonly department=signal('');readonly sort=signal('name');readonly page=signal(1);readonly total=signal<number|null>(null);readonly pages=signal(0);
 readonly courseFilter=signal('');readonly semesterFilter=signal('');
 readonly typeFilter = signal('');
 readonly classificationFilter = signal('');
 readonly pageSize = signal(10);

readonly curriculumSubjectId = signal<number | null>(null);

readonly curriculumSearch = signal('');

readonly curriculumSubjects = computed(() => {
  const term = this.curriculumSearch().trim().toLowerCase();
  const subjects = this.items();

  return term
    ? subjects.filter(item =>
        `${item.name} ${item.code} ${this.typeLabel(item.subject_type)}`.toLowerCase().includes(term))
    : subjects;
});

readonly curriculumSubject = computed(() => {
  const subjects = this.curriculumSubjects();

  return subjects.find(
    item => item.id === this.curriculumSubjectId()
  ) ?? subjects[0] ?? null;
});

readonly curriculumTree = computed(() => {
  const subject = this.curriculumSubject();
  if (!subject || !Array.isArray(subject.mappings)) return null;

  const branches = new Map<number, CurriculumMapping[]>();
  for (const mapping of this.matchingMappings(subject)) {
    const mappings = branches.get(mapping.course_id) ?? [];
    mappings.push(mapping);
    branches.set(mapping.course_id, mappings);
  }

  return [...branches.entries()].map(([id, mappings]) => ({
    id,
    course: this.courses().find(course => course.id === id),
    mappings,
  }));
});

selectCurriculumSubject(item: Item): void {
  this.curriculumSubjectId.set(item.id);
}
 readonly totalCredits = signal<number | null>(null);
 readonly exporting = signal(false);
 readonly exportError = signal('');
 readonly order = signal<'asc' | 'desc'>('asc');
 readonly columns: { key: DirectoryColumn; title: string }[] = [
   {key:'code',title:'Subject Code'}, {key:'name',title:'Subject Name'}, {key:'course',title:'Course (Mapped)'},
   {key:'semester',title:'Semester (Mapped)'}, {key:'credits',title:'Credits'}, {key:'type',title:'Type'},
   {key:'classification',title:'Classification'},
 ];
 readonly selected=signal<Item|null>(null);readonly mode=signal<'add'|'edit'|'view'>('add');readonly action=signal<'archive'|'restore'>('archive');readonly mappings=signal<CurriculumMapping[]>([]);private request=0;private summaryRequest=0;
 readonly pendingMapping=signal<CurriculumMapping|null>(null);
 readonly form=this.fb.nonNullable.group({code:[''],name:[''],department_id:[0],description:[''],credits:[0],subject_type:['theory']});
 readonly mappingForm=this.fb.nonNullable.group({course_id:[0],semester_id:[0],is_elective:[false]});
 readonly bulkMappingForm=this.fb.nonNullable.group({course_id:[0],semester_id:[0],is_elective:[false]});
 readonly bulkMappingError=signal('');
 readonly selectedMappingSubjects=computed(()=>this.items().filter(item=>this.bulk.selected(item.id)&&item.status==='active'));
 readonly selectedMappingCredits=computed(()=>Math.round(this.selectedMappingSubjects().reduce((total,item)=>total+Number(item.credits||0),0)*100)/100);
 bulkMappingSemesters():Choice[]{const course=Number(this.bulkMappingForm.controls.course_id.value);return this.semesters().filter(semester=>semester.status==='active'&&Number(semester.course_id)===course);}
 resetBulkMappingSemester():void{this.bulkMappingForm.controls.semester_id.setValue(0);this.bulkMappingError.set('');}
 openBulkMapping():void{if(this.bulk.busy()||!this.selectedMappingSubjects().length)return;this.bulkMappingForm.reset({course_id:0,semester_id:0,is_elective:false});this.bulkMappingError.set('');this.bulkMappingDialog?.nativeElement.showModal();}
 closeBulkMapping():void{if(!this.bulk.busy())this.bulkMappingDialog?.nativeElement.close();}
 submitBulkMapping():void{
  if(this.bulk.busy())return;
  const selected=this.selectedMappingSubjects(),value=this.bulkMappingForm.getRawValue();
  if(!selected.length||selected.length>50){this.bulkMappingError.set('Select between 1 and 50 active subjects on this page.');return;}
  if(!this.courses().some(course=>course.status==='active'&&Number(course.id)===Number(value.course_id))||!this.bulkMappingSemesters().some(semester=>Number(semester.id)===Number(value.semester_id))){this.bulkMappingError.set('Select an active program and a matching active semester.');return;}
  this.bulkMappingError.set('');this.bulk.busy.set(true);
  this.subjects.bulkMap({subject_ids:selected.map(item=>item.id),course_id:Number(value.course_id),semester_id:Number(value.semester_id),is_elective:value.is_elective}).subscribe({
   next:result=>{this.bulk.busy.set(false);if(!result.success){this.bulkMappingError.set(result.message||'Unable to map subjects.');return;}this.bulkMappingDialog?.nativeElement.close();this.load();this.bulk.report.set(`${result.data.created.length} mapped; ${result.data.already_present.length} already mapped.`);},
   error:(error:HttpErrorResponse)=>{this.bulk.busy.set(false);const conflicts=Array.isArray(error.error?.conflicts)?error.error.conflicts as {subject_id:number;reason:string}[]:[];const details=conflicts.map(conflict=>{const subject=selected.find(item=>item.id===conflict.subject_id);return `${subject?.code||conflict.subject_id}: ${conflict.reason==='inactive_mapping'?'mapping is inactive':conflict.reason==='classification_conflict'?'classification differs':'subject is unavailable'}`;}).join('; ');this.bulkMappingError.set((error.error?.message||'Unable to map subjects. Check the connection and retry.')+(details?' '+details+'. Review these subjects individually in Manage Curriculum.':''));}
  });
 }
 readonly singular='Subject';readonly title='Subjects';
 ngOnInit():void{const p=new URLSearchParams(window.location.search);const department=p.get('department_id'),course=p.get('course_id'),semester=p.get('semester_id');if(department&&/^\d+$/.test(department))this.department.set(department);if(course&&/^\d+$/.test(course))this.courseFilter.set(course);if(semester&&/^\d+$/.test(semester))this.semesterFilter.set(semester);this.load();this.refreshSummary();this.loadChoices();}
 private list(query:Record<string,string|number>):Observable<Page>{return this.subjects.list(query);}
 private query() {
   return {
     search: this.search().trim(), status: this.status(), department_id: this.department(),
     course_id: this.courseFilter(), semester_id: this.semesterFilter(),
     sortBy: ['name', 'code', 'created_at'].includes(this.sort()) ? this.sort() : 'name',
     sortOrder: this.order(),
   };
 }

 private checkedPage(result: Page): Page {
   if (!result.success || !Array.isArray(result.data) || !Number.isInteger(result.pagination?.total)) {
     throw new Error('Unexpected directory response.');
   }
   return result;
 }

 private allSubjects(filters: Record<string, string | number> = {}) {
   const fetchPage = (page: number) => this.list({...filters, page, limit: 100}).pipe(map(r => this.checkedPage(r)));
   return fetchPage(1).pipe(
     expand((result, index) => index + 1 < result.pagination.totalPages ? fetchPage(index + 2) : of()),
     reduce((rows: Item[], result) => [...rows, ...result.data], []),
   );
 }

 private withMappings(rows: Item[], required = false): Observable<Item[]> {
   return from(rows.entries()).pipe(
     mergeMap(([index, row]) => this.subjects.get(row.id).pipe(
       map(result => {
         if (!result.success || !Array.isArray(result.data?.mappings)) throw new Error('Unable to load mappings.');
         return {index, row: {...row, mappings: result.data.mappings}};
       }),
       catchError(error => {
         if (required) throw error;
         return of({index, row});
       }),
     ), 6),
     toArray(),
     map(results => results.sort((a, b) => a.index - b.index).map(result => result.row)),
   );
 }

 private filteredRecords() {
   const type = this.typeFilter();
   const classification = this.classificationFilter();
   const sort = this.sort();
   const order = this.order() === 'asc' ? 1 : -1;
   return this.allSubjects(this.query()).pipe(
     switchMap(rows => this.withMappings(rows.filter(row => !type || row.subject_type === type), true)),
     map(rows => {
       const filtered = rows.filter(row => !classification || this.classifications(row).includes(classification));
       const key = (row: Item) => {
         switch (sort) {
           case 'course': return this.mappedCourses(row).join(', ');
           case 'semester': return this.mappedSemesters(row).join(', ');
           case 'credits': return String(row.credits);
           case 'type': return this.typeLabel(row.subject_type);
           case 'classification': return this.classifications(row).join(', ');
           default: return '';
         }
       };
       return filtered.sort((a, b) => order * (sort === 'credits' ? Number(a.credits) - Number(b.credits)
         : key(a).localeCompare(key(b), undefined, {numeric: true})));
     }),
   );
 }

 load(): void {
   this.bulk.clear();
   const request = ++this.request;
   const limit = this.pageSize();
   const page = this.page();
   this.loading.set(true);
   this.error.set('');
   const local = this.typeFilter() || this.classificationFilter() || !['name', 'code', 'created_at'].includes(this.sort());
   const results = local ? this.filteredRecords().pipe(map(rows => ({
     data: rows.slice((page - 1) * limit, page * limit),
     pagination: {total: rows.length, totalPages: Math.ceil(rows.length / limit)},
   }))) : this.list({...this.query(), page, limit}).pipe(
     map(response => this.checkedPage(response)),
     switchMap(response => this.withMappings(response.data).pipe(map(data => ({...response, data})))),
   );
   results.subscribe({
     next: result => {
       if (request !== this.request) return;
       const {total, totalPages} = result.pagination;
       if (totalPages && page > totalPages) {
         this.page.set(totalPages);
         this.load();
         return;
       }
       if (!totalPages) this.page.set(1);
       this.items.set(result.data);
       this.total.set(total);
       this.pages.set(totalPages);
       this.loading.set(false);
     },
     error: error => {
       if (request !== this.request) return;
       this.loading.set(false);
       this.total.set(null);
       this.error.set(this.message(error));
     },
   });
 }

 refreshSummary(): void {
   const request = ++this.summaryRequest;
   this.summaryLoading.set(true);
   const count = (status = '') => this.list({page: 1, limit: 1, status}).pipe(
     map(result => this.checkedPage(result).pagination.total), catchError(() => of(null)),
   );
   const credits = this.allSubjects().pipe(
     map(rows => rows.reduce((sum, row) => sum + Math.round(Number(row.credits) * 10), 0) / 10),
     catchError(() => of(null)),
   );
   forkJoin({all: count(), active: count('active'), inactive: count('inactive'), credits}).subscribe(result => {
     if (request !== this.summaryRequest) return;
     this.totals.update(old => ({
       all: result.all ?? old.all, active: result.active ?? old.active, inactive: result.inactive ?? old.inactive,
     }));
     if (result.credits !== null) this.totalCredits.set(result.credits);
     this.summaryError.set(Object.values(result).some(value => value === null));
     this.summaryLoading.set(false);
   });
 }

 statusPercent(value: number | null): string {
   const total = this.totals().all;
   return value === null || total === null ? 'Percentage unavailable'
     : (total ? (value / total * 100).toFixed(1) : '0.0') + '% of total subjects';
 }

 typeLabel(type: Item['subject_type']): string {
   return {theory: 'Theory', practical: 'Practical', theory_practical: 'Theory + Practical'}[type] ?? type;
 }

 private matchingMappings(item: Item): CurriculumMapping[] {
   return (item.mappings ?? []).filter(mapping =>
     (!this.courseFilter() || String(mapping.course_id) === this.courseFilter())
     && (!this.semesterFilter() || String(mapping.semester_id) === this.semesterFilter()));
 }

 mappedCourses(item: Item): string[] {
   return [...new Set(this.matchingMappings(item).map(mapping => {
     const course = this.courses().find(choice => Number(choice.id) === Number(mapping.course_id));
     return course?.code || course?.name || 'Unavailable';
   }))];
 }

 mappedSemesters(item: Item): string[] {
   return [...new Set(this.matchingMappings(item).map(mapping => this.choiceName(this.semesters(), mapping.semester_id)))];
 }

 classifications(item: Item): string[] {
   return [...new Set(this.matchingMappings(item).map(mapping => Number(mapping.is_elective) ? 'Elective' : 'Core'))];
 }

 sortColumn(column: DirectoryColumn): void {
   this.order.set(this.sort() === column && this.order() === 'asc' ? 'desc' : 'asc');
   this.sort.set(column);
   this.apply();
 }

 exportCsv(): void {
   if (this.exporting()) return;
   this.exporting.set(true);
   this.exportError.set('');
   this.filteredRecords().subscribe({
     next: rows => {
       const records = rows.map(row => [
         row.code, row.name, this.mappedCourses(row).join('; '), this.mappedSemesters(row).join('; '),
         row.credits, this.typeLabel(row.subject_type), this.classifications(row).join('; '), row.status ?? '',
       ]);
       const header = [...this.columns.map(column => column.title), 'Status'];
       const csv = [header, ...records].map(row => row.map(value => {
         const text = String(value);
         return '"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
       }).join(',')).join('\r\n');
       const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
       const link = document.createElement('a');
       link.href = url;
       link.download = 'subjects.csv';
       link.click();
       setTimeout(() => URL.revokeObjectURL(url), 0);
       this.exporting.set(false);
     },
     error: () => {
       this.exporting.set(false);
       this.exportError.set('Unable to export subjects. Try again.');
     },
   });
 }

 private choices(path:string){const load=(p:number)=>this.http.get<ChoicePage>(`${API_BASE_URL}/${path}`,{params:new HttpParams().set('page',p).set('limit',100),withCredentials:true});return load(1).pipe(expand(r=>r.success&&r.pagination&&r.pagination.page<r.pagination.totalPages?load(r.pagination.page+1):of()),reduce((all:Choice[],r)=>{if(!r.success||!r.pagination||!Array.isArray(r.data))throw new Error('Invalid response');return [...all,...r.data]},[]));}
 loadChoices():void{this.choicesError.set('');const options=forkJoin({departments:this.choices('departments'),courses:this.choices('courses'),semesters:this.choices('semesters')});options.subscribe({next:r=>{this.departments.set(r.departments);this.courses.set(r.courses);this.semesters.set(r.semesters)},error:()=>this.choicesError.set('Unable to load selection options. Retry before saving.')});}
 apply():void{this.page.set(1);this.load()}clear():void{this.search.set('');this.status.set('');this.department.set('');this.courseFilter.set('');this.semesterFilter.set('');this.typeFilter.set('');this.classificationFilter.set('');this.sort.set('name');this.order.set('asc');this.apply()}changePage(delta:number):void{const p=this.page()+delta;if(!this.loading()&&p>=1&&p<=this.pages()){this.page.set(p);this.load()}}
 choiceName(items:Choice[],id:number|undefined):string{return items.find(x=>Number(x.id)===Number(id))?.name??'Unavailable'}
 open(item?:Item,view=false):void{this.selected.set(item??null);this.mode.set(view?'view':item?'edit':'add');this.formError.set('');this.mappings.set([]);this.form.reset({code:item?.code??'',name:item?.name??'',department_id:item?.department_id??0,description:item?.description??'',credits:item?.credits??0,subject_type:item?.subject_type??'theory'});this.formDialog?.nativeElement.showModal();if(item&&view)this.loadDetail(item.id);}
 private loadDetail(id:number):void{this.detailLoading.set(true);this.subjects.get(id).subscribe({next:r=>{this.detailLoading.set(false);if(r.success&&r.data){this.selected.set(r.data);this.mappings.set(r.data.mappings??[])}else this.formError.set(r.message||'Unable to load curriculum.');},error:e=>{this.detailLoading.set(false);this.formError.set(this.message(e))}})}
 close():void{if(!this.saving())this.formDialog?.nativeElement.close()}
 openCurriculum(item:Item):void{this.selected.set(item);this.mappings.set([]);this.formError.set('');this.mappingForm.reset({course_id:0,semester_id:0,is_elective:false});this.curriculumDialog?.nativeElement.showModal();this.loadDetail(item.id)}
 closeCurriculum():void{if(!this.saving())this.curriculumDialog?.nativeElement.close()}
 save():void{if(this.saving()||this.mode()==='view')return;this.form.markAllAsTouched();const v=this.form.getRawValue();if(this.choicesError()||!v.department_id||this.form.invalid){this.formError.set(this.choicesError()||'Select a department and enter valid details.');return}if(!v.code.trim()||!v.name.trim()||v.code.trim().length>30||v.name.trim().length>150||!Number.isFinite(Number(v.credits))||Number(v.credits)<0||Number(v.credits)>999.9){this.formError.set('Enter a valid code, subject name and credits.');return}const item=this.selected();const data:SubjectInput={code:v.code.trim(),name:v.name.trim(),department_id:Number(v.department_id),description:v.description,credits:Number(v.credits),subject_type:v.subject_type as SubjectInput['subject_type']};this.saving.set(true);this.formError.set('');(item?this.subjects.update(item.id,data):this.subjects.create(data)).subscribe({next:r=>{this.saving.set(false);if(!r.success){this.formError.set(r.message||'Unable to save.');return}this.formDialog?.nativeElement.close();this.toast.success(`Subject ${item?'updated':'created'} successfully.`);if(!item)this.page.set(1);this.load();this.refreshSummary()},error:e=>{this.saving.set(false);this.formError.set(this.message(e))}})}
 confirm(item:Item,action:'archive'|'restore'):void{this.selected.set(item);this.action.set(action);this.formError.set('');this.confirmDialog?.nativeElement.showModal()}closeConfirm():void{if(!this.saving())this.confirmDialog?.nativeElement.close()}
 perform():void{const item=this.selected();if(!item||this.saving())return;const service=this.subjects,action=this.action();const request:Observable<Result>=action==='archive'?service.archive(item.id):service.restore(item.id);this.saving.set(true);this.formError.set('');request.subscribe({next:r=>{this.saving.set(false);if(!r.success){this.formError.set(r.message||'Unable to update status.');return}this.confirmDialog?.nativeElement.close();this.toast.success(`${this.singular} ${action==='archive'?'archived':'restored'} successfully.`);this.load();this.refreshSummary()},error:e=>{this.saving.set(false);this.formError.set(this.message(e))}})}
 addMapping():void{const item=this.selected(),v=this.mappingForm.getRawValue();if(!item||this.saving()||!v.course_id||!v.semester_id){this.formError.set('Select a course and semester.');return}this.saving.set(true);this.formError.set('');this.subjects.addMapping(item.id,{course_id:Number(v.course_id),semester_id:Number(v.semester_id),is_elective:v.is_elective}).subscribe({next:r=>{this.saving.set(false);if(!r.success){this.formError.set(r.message||'Unable to add mapping.');return}this.toast.success('Curriculum mapping created successfully.');this.mappingForm.reset({course_id:0,semester_id:0,is_elective:false});this.loadDetail(item.id);this.load()},error:e=>{this.saving.set(false);this.formError.set(this.message(e))}})}
 confirmMapping(mapping:CurriculumMapping):void{this.pendingMapping.set(mapping);this.formError.set('');this.mappingConfirmDialog?.nativeElement.showModal()}
 closeMappingConfirm():void{if(!this.saving())this.mappingConfirmDialog?.nativeElement.close()}
 mappingStatus():void{const item=this.selected(),mapping=this.pendingMapping();if(!item||!mapping||this.saving())return;this.saving.set(true);this.formError.set('');this.subjects.mappingStatus(item.id,mapping.id,mapping.status==='active'?'inactive':'active').subscribe({next:r=>{this.saving.set(false);if(!r.success){this.formError.set(r.message||'Unable to update mapping.');return}this.mappingConfirmDialog?.nativeElement.close();this.toast.success('Curriculum mapping updated successfully.');this.loadDetail(item.id);this.load()},error:e=>{this.saving.set(false);this.formError.set(this.message(e))}})}
 toggleElective(mapping:CurriculumMapping):void{const item=this.selected();if(!item||this.saving())return;this.saving.set(true);this.formError.set('');this.subjects.mappingElective(item.id,mapping.id,!mapping.is_elective).subscribe({next:r=>{this.saving.set(false);if(!r.success){this.formError.set(r.message||'Unable to update mapping.');return}this.toast.success('Curriculum mapping updated successfully.');this.loadDetail(item.id);this.load()},error:e=>{this.saving.set(false);this.formError.set(this.message(e))}})}
 private message(e:HttpErrorResponse):string{const d=e.error?.errors;if(Array.isArray(d)&&d.length)return d.map((x:{msg?:string;message?:string})=>x.message||x.msg).filter(Boolean).join(' ');return typeof e.error?.message==='string'?e.error.message:'The service is unavailable. Please try again.'}

  runBulk(action: 'archive' | 'restore'): void { this.bulk.run(this.items(), action, item => action === 'archive' ? this.subjects.archive(item.id) : this.subjects.restore(item.id), () => { this.load(); this.refreshSummary(); }); }
}
