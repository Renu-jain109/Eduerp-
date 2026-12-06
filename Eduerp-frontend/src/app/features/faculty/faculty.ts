import { ActivatedRoute, Router } from '@angular/router';
import { DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component,ElementRef,OnInit,ViewChild,computed,inject,signal } from '@angular/core';
import { HttpClient,HttpErrorResponse,HttpParams } from '@angular/common/http';
import { FormBuilder,ReactiveFormsModule,Validators } from '@angular/forms';
import { catchError,expand,forkJoin,map,of,reduce } from 'rxjs';
import { API_BASE_URL } from '../../core/api-config';
import { openRecordLink } from '../../core/open-record-link';
import { Faculty as FacultyRecord,FacultyInput } from '../../core/models/faculty.model';
import { FacultyService } from '../../core/services/faculty.service';
import { DesignationService } from '../../core/services/designation.service';
import { Designation } from '../../core/models/designation.model';
import { SuccessToastComponent,SuccessToastService } from '../../shared/success-toast';

type Choice={id:number;name:string;status:string};
type ChoicePage={success:boolean;data:Choice[];pagination:{page:number;totalPages:number}};
@Component({selector:'app-faculty',imports:[ReactiveFormsModule,SuccessToastComponent],templateUrl:'./faculty.html',styleUrls:['../academic-structure/academic-structure.css','../academic-structure/academic-cards.css','./faculty.css']})
export class Faculty implements OnInit {
  constructor() {
    openRecordLink(id => this.service.get(id), record => this.open(record, true), message => this.error.set(message));
  }

  private readonly quickRoute = inject(ActivatedRoute);
  private readonly quickRouter = inject(Router);
  private readonly quickDestroy = inject(DestroyRef);
  ngAfterViewInit(): void {
    this.quickRoute.queryParamMap.pipe(takeUntilDestroyed(this.quickDestroy)).subscribe(params => {
      if (params.get('action') !== 'create') return;
      queueMicrotask(() => {
        if (this.quickDestroy.destroyed || this.quickRoute.snapshot.queryParamMap.get('action') !== 'create' || !this.formDialog) return;
        this.open();
        void this.quickRouter.navigate([], { relativeTo: this.quickRoute, queryParams: { action: null }, queryParamsHandling: 'merge', replaceUrl: true });
      });
    });
  }
 private readonly designationService=inject(DesignationService); readonly designations=signal<Designation[]>([]); readonly designationSearch=signal(''); readonly filteredDesignations=computed(()=>{const q=this.designationSearch().trim().toLowerCase(); return this.designations().filter(d=>!q || (d.name+' '+d.code).toLowerCase().includes(q) || d.id===Number(this.form.controls.designation_id.value));});
 private readonly http=inject(HttpClient);private readonly fb=inject(FormBuilder);private readonly service=inject(FacultyService);private readonly toast=inject(SuccessToastService);
 @ViewChild('formDialog') formDialog?:ElementRef<HTMLDialogElement>;@ViewChild('confirmDialog') confirmDialog?:ElementRef<HTMLDialogElement>;
 readonly items=signal<FacultyRecord[]>([]);readonly departments=signal<Choice[]>([]);readonly choicesError=signal('');readonly error=signal('');readonly formError=signal('');readonly loading=signal(false);readonly saving=signal(false);
 readonly totals=signal<{all:number|null;active:number|null;inactive:number|null}>({all:null,active:null,inactive:null});readonly summaryLoading=signal(true);readonly summaryError=signal(false);readonly search=signal('');readonly status=signal('');readonly department=signal('');readonly employmentFilter=signal('');readonly sort=signal('name');readonly page=signal(1);readonly total=signal<number|null>(null);readonly pages=signal(0);
 readonly selected=signal<FacultyRecord|null>(null);readonly mode=signal<'add'|'edit'|'view'>('add');readonly action=signal<'archive'|'restore'>('archive');private request=0;private summaryRequest=0;
 readonly form=this.fb.nonNullable.group({department_id:[0],full_name:[''],email:['',[Validators.email]],mobile:[''],designation_id:[0],qualification:[''],joining_date:[''],employment_status:['active']});
 ngOnInit():void{const id=new URLSearchParams(window.location.search).get('department_id');if(id&&/^\d+$/.test(id))this.department.set(id);this.load();this.refreshSummary();this.loadChoices();this.loadDesignations();}
 load():void{const request=++this.request;this.loading.set(true);this.error.set('');this.service.list({page:this.page(),limit:10,search:this.search().trim(),status:this.status(),department_id:this.department(),employment_status:this.employmentFilter(),sortBy:this.sort(),sortOrder:'asc'}).subscribe({next:r=>{if(request!==this.request)return;if(!r.success||!Array.isArray(r.data)||!r.pagination||!Number.isInteger(r.pagination.total)){this.loading.set(false);this.total.set(null);this.error.set('Unexpected directory response.');return}if(r.pagination.totalPages&&this.page()>r.pagination.totalPages){this.page.set(r.pagination.totalPages);this.load();return}if(!r.pagination.totalPages)this.page.set(1);this.items.set(r.data);this.total.set(r.pagination.total);this.pages.set(r.pagination.totalPages);this.loading.set(false)},error:e=>{if(request===this.request){this.loading.set(false);this.total.set(null);this.error.set(this.message(e))}}});}
 refreshSummary():void{const req=++this.summaryRequest;this.summaryLoading.set(true);const count=(status='')=>this.service.list({page:1,limit:1,status}).pipe(map(r=>r.success&&Number.isInteger(r.pagination?.total)?r.pagination.total:null),catchError(()=>of(null)));forkJoin({all:count(),active:count('active'),inactive:count('inactive')}).subscribe(r=>{if(req!==this.summaryRequest)return;this.totals.update(old=>({all:r.all??old.all,active:r.active??old.active,inactive:r.inactive??old.inactive}));this.summaryError.set(r.all===null||r.active===null||r.inactive===null);this.summaryLoading.set(false)});}
 hasCurrentDesignation():boolean{return this.designations().some(d=>d.id===Number(this.selected()?.designation_id));}
 loadDesignations():void{const get=(page:number)=>this.designationService.list({page,limit:100,status:'active'});get(1).pipe(expand(r=>r.pagination.page<r.pagination.totalPages?get(r.pagination.page+1):of()),reduce((all:Designation[],r)=>[...all,...r.data],[])).subscribe({next:r=>this.designations.set(r),error:()=>this.choicesError.set('Unable to load designations. Retry before saving.')});}
 loadChoices():void{this.choicesError.set('');const get=(page:number)=>this.http.get<ChoicePage>(`${API_BASE_URL}/departments`,{params:new HttpParams().set('page',page).set('limit',100),withCredentials:true});get(1).pipe(expand(r=>r.success&&r.pagination&&r.pagination.page<r.pagination.totalPages?get(r.pagination.page+1):of()),reduce((all:Choice[],r)=>{if(!r.success||!r.pagination||!Array.isArray(r.data))throw Error();return [...all,...r.data]},[])).subscribe({next:r=>this.departments.set(r),error:()=>this.choicesError.set('Unable to load selection options. Retry before saving.')});}
 apply():void{this.page.set(1);this.load()}clear():void{this.search.set('');this.status.set('');this.department.set('');this.employmentFilter.set('');this.sort.set('name');this.apply()}changePage(delta:number):void{const p=this.page()+delta;if(!this.loading()&&p>=1&&p<=this.pages()){this.page.set(p);this.load()}}
 choiceName(items:Choice[],id:number|undefined):string{return items.find(x=>Number(x.id)===Number(id))?.name??'Unavailable'}
 open(item?:FacultyRecord,view=false):void{this.selected.set(item??null);this.mode.set(view?'view':item?'edit':'add');this.formError.set('');this.form.reset({department_id:item?.department_id??0,full_name:item?.full_name??'',email:item?.email??'',mobile:item?.mobile??'',designation_id:item?.designation_id??0,qualification:item?.qualification??'',joining_date:item?.joining_date??'',employment_status:item?.employment_status??'active'});this.formDialog?.nativeElement.showModal()}
 close():void{if(!this.saving())this.formDialog?.nativeElement.close()}
 save():void{if(this.saving()||this.mode()==='view')return;this.form.markAllAsTouched();const v=this.form.getRawValue();if(this.choicesError()||!v.department_id||this.form.invalid){this.formError.set(this.choicesError()||'Select a department and enter valid details.');return}if(!v.full_name.trim()||!v.email.trim()||!v.designation_id||!v.qualification.trim()||!/^\d{4}-\d{2}-\d{2}$/.test(v.joining_date)){this.formError.set('Complete name, valid email, designation, qualification and joining date.');return}const item=this.selected();const data:FacultyInput={full_name:v.full_name.trim(),email:v.email.trim(),mobile:v.mobile.trim()||null,department_id:Number(v.department_id),designation_id:Number(v.designation_id),qualification:v.qualification.trim(),joining_date:v.joining_date,employment_status:v.employment_status as FacultyInput['employment_status']};this.saving.set(true);this.formError.set('');(item?this.service.update(item.id,data):this.service.create(data)).subscribe({next:r=>{this.saving.set(false);if(!r.success){this.formError.set(r.message||'Unable to save.');return}this.formDialog?.nativeElement.close();this.toast.success(`Faculty ${item?'updated':'created'} successfully.`);if(!item)this.page.set(1);this.load();this.refreshSummary()},error:e=>{this.saving.set(false);this.formError.set(this.message(e))}})}
 confirm(item:FacultyRecord,action:'archive'|'restore'):void{this.selected.set(item);this.action.set(action);this.formError.set('');this.confirmDialog?.nativeElement.showModal()}closeConfirm():void{if(!this.saving())this.confirmDialog?.nativeElement.close()}
 perform():void{const item=this.selected();if(!item||this.saving())return;const action=this.action();this.saving.set(true);this.formError.set('');(action==='archive'?this.service.archive(item.id):this.service.restore(item.id)).subscribe({next:r=>{this.saving.set(false);if(!r.success){this.formError.set(r.message||'Unable to update status.');return}this.confirmDialog?.nativeElement.close();this.toast.success(`Faculty ${action==='archive'?'archived':'restored'} successfully.`);this.load();this.refreshSummary()},error:e=>{this.saving.set(false);this.formError.set(this.message(e))}})}
 private message(e:HttpErrorResponse):string{const d=e.error?.errors;if(Array.isArray(d)&&d.length)return d.map((x:{msg?:string;message?:string})=>x.message||x.msg).filter(Boolean).join(' ');return typeof e.error?.message==='string'?e.error.message:'The service is unavailable. Please try again.'}
}
