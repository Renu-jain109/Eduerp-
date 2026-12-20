import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
export interface TimetableEntry {id:number;allocation_id:number;weekday:number;start_time:string;end_time:string;room:string;session_type:'theory'|'practical';notes:string|null;effective_from:string|null;effective_to:string|null;status:'active'|'inactive';publication_status:'draft'|'published';subject_id:number;subject_name:string;subject_code:string;faculty_id:number;faculty_name:string;course_id:number;course_name:string;semester_id:number;semester_name:string;section_id:number;section_name:string;academic_year_id:number;academic_year_name:string;batch_id:number|null;batch_name:string|null;year_start?:string|null;year_end?:string|null;}
export type StudentTimetableState='published'|'not_published'|'no_allocations'|'no_scope';
export interface StudentTimetableStatus {state:StudentTimetableState;allocations:number;published_entries:number;scope:{academic_year_name:string;year_start:string;year_end:string;semester_name:string;course_name:string;section_name:string|null;batch_name:string|null}|null;}
export interface TimetableInput {allocation_id:number;weekday:number;start_time:string;end_time:string;room:string;session_type:string;notes:string;effective_from:string;effective_to?:string|null;publication_status?:'draft'|'published';}
export interface TimetablePeriod {weekday:number;start_time:string;end_time:string;is_break:boolean;}
@Injectable({providedIn:'root'}) export class TimetableService {
 private readonly http=inject(HttpClient);private readonly url=`${API_BASE_URL}/timetable`;
 list(filters:Record<string,string>={}){let params=new HttpParams();for(const [key,value] of Object.entries(filters))if(value)params=params.set(key,value);return this.http.get<{success:boolean;data:TimetableEntry[]}>(this.url,{params,withCredentials:true});}
 studentStatus(){return this.http.get<{success:boolean;data:StudentTimetableStatus}>(`${this.url}/student-status`,{withCredentials:true});}
 periods(year:number){return this.http.get<{success:boolean;data:TimetablePeriod[]}>(`${this.url}/periods/${year}`,{withCredentials:true});}
 setPeriods(year:number,periods:TimetablePeriod[]){return this.http.put<{success:boolean}>(`${this.url}/periods/${year}`,{periods},{withCredentials:true});}
 create(input:TimetableInput){return this.http.post<{success:boolean;data:{id:number}}>(this.url,input,{withCredentials:true});}
 update(id:number,input:TimetableInput){return this.http.patch<{success:boolean;data:{id:number}}>(`${this.url}/${id}`,input,{withCredentials:true});}
 status(id:number,action:'archive'|'restore'|'publish'){return this.http.post(`${this.url}/${id}/${action}`,null,{withCredentials:true});}
}
