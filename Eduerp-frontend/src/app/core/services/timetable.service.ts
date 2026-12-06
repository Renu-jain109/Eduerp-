import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
export interface TimetableEntry {id:number;allocation_id:number;weekday:number;start_time:string;end_time:string;room:string;session_type:'theory'|'practical';notes:string|null;effective_from:string|null;effective_to:string|null;status:'active'|'inactive';subject_id:number;subject_name:string;subject_code:string;faculty_id:number;faculty_name:string;course_id:number;course_name:string;semester_id:number;semester_name:string;section_id:number;section_name:string;academic_year_id:number;academic_year_name:string;batch_id:number|null;batch_name:string|null;}
export interface TimetableInput {allocation_id:number;weekday:number;start_time:string;end_time:string;room:string;session_type:string;notes:string;effective_from:string;effective_to?:string|null;}
@Injectable({providedIn:'root'}) export class TimetableService {
 private readonly http=inject(HttpClient);private readonly url=`${API_BASE_URL}/timetable`;
 list(filters:Record<string,string>={}){let params=new HttpParams();for(const [key,value] of Object.entries(filters))if(value)params=params.set(key,value);return this.http.get<{success:boolean;data:TimetableEntry[]}>(this.url,{params,withCredentials:true});}
 create(input:TimetableInput){return this.http.post<{success:boolean;data:{id:number}}>(this.url,input,{withCredentials:true});}
 update(id:number,input:TimetableInput){return this.http.patch<{success:boolean;data:{id:number}}>(`${this.url}/${id}`,input,{withCredentials:true});}
 status(id:number,action:'archive'|'restore'){return this.http.post(`${this.url}/${id}/${action}`,null,{withCredentials:true});}
}
