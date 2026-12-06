import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { EMPTY, expand, map, reduce } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export interface Allocation { id:number; faculty_id:number; faculty_name:string; faculty_code:string; course_subject_id:number; subject_name:string; subject_code:string; course_id:number; course_name:string; department_id:number; department_name:string; academic_year_id:number; academic_year_name:string; semester_id:number; semester_name:string; section_id:number; section_name:string; batch_id:number|null; batch_name:string|null; status:'active'|'inactive'; }
export interface AllocationInput { faculty_id:number; course_subject_id:number; section_id:number; batch_id:number|null; }
export interface Choice { id:number; name:string; code?:string; faculty_code?:string; full_name?:string; }
interface Page<T> { success:boolean; data:T[]; pagination:{page:number;limit:number;total:number;totalPages:number}; }

@Injectable({providedIn:'root'})
export class SubjectAllocationService {
  private readonly http=inject(HttpClient);
  private readonly url=`${API_BASE_URL}/subject-allocations`;
  list(query:Record<string,string|number>) { let p=new HttpParams();for(const [k,v] of Object.entries(query))if(v!==''&&v!==null)p=p.set(k,String(v));return this.http.get<Page<Allocation>>(this.url,{params:p,withCredentials:true}); }
  summary(){return this.http.get<{success:boolean;data:{total:number;active:number;faculty:number}}>(`${this.url}/summary`,{withCredentials:true});}
  create(data:AllocationInput){return this.http.post<{success:boolean;data:Allocation}>(this.url,data,{withCredentials:true});}
  update(id:number,data:AllocationInput){return this.http.patch<{success:boolean;data:Allocation}>(`${this.url}/${id}`,data,{withCredentials:true});}
  status(id:number,action:'archive'|'restore'){return this.http.post<{success:boolean;data:Allocation}>(`${this.url}/${id}/${action}`,null,{withCredentials:true});}
  all(resource:string,filters:Record<string,string|number>={}) {
    const get=(page:number)=>{let params=new HttpParams().set('page',page).set('limit',100);for(const [k,v] of Object.entries(filters))if(v!=='')params=params.set(k,String(v));return this.http.get<Page<Choice>>(`${API_BASE_URL}/${resource}`,{params,withCredentials:true});};
    return get(1).pipe(expand(r=>r.pagination.page<r.pagination.totalPages?get(r.pagination.page+1):EMPTY),reduce((all:Choice[],r)=>all.concat(r.data),[]));
  }
}
