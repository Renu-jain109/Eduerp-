import { HttpClient, HttpParams } from '@angular/common/http';import { Injectable, inject } from '@angular/core';import { API_BASE_URL } from '../api-config';import { Faculty, FacultyInput } from '../models/faculty.model';
type Result={success:boolean;message:string;data:Faculty};type Page={success:boolean;data:Faculty[];pagination:{page:number;limit:number;total:number;totalPages:number}};
@Injectable({providedIn:'root'}) export class FacultyService {private readonly http=inject(HttpClient);private readonly url=`${API_BASE_URL}/faculty`;
 list(query:Record<string,string|number>={}){let params=new HttpParams();for(const [key,value] of Object.entries(query))if(value!=='')params=params.set(key,String(value));return this.http.get<Page>(this.url,{params,withCredentials:true});}
 get(id:number){return this.http.get<Result>(`${this.url}/${id}`,{withCredentials:true});} create(data:FacultyInput){return this.http.post<Result>(this.url,data,{withCredentials:true});} update(id:number,data:Partial<FacultyInput>){return this.http.patch<Result>(`${this.url}/${id}`,data,{withCredentials:true});} archive(id:number){return this.http.delete<Result>(`${this.url}/${id}`,{withCredentials:true});} restore(id:number){return this.http.post<Result>(`${this.url}/${id}/restore`,null,{withCredentials:true});}
 myStudents(){return this.http.get<{data:FacultyStudent[]}>(this.url+'/me/students',{withCredentials:true});}
}
export interface FacultyStudent { id:number; student_id:string; full_name:string; course_name:string; semester:string; section:string }
