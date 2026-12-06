import { HttpClient,HttpParams } from '@angular/common/http';
import { Injectable,inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { Course,CourseInput } from '../models/course.model';
export interface CoursePage { success:boolean; data:Course[]; pagination:{page:number;limit:number;total:number;totalPages:number}; }
export interface CourseResult {success:boolean;message?:string;data?:Course;}
@Injectable({providedIn:'root'}) export class CourseService {
 private readonly http=inject(HttpClient);private readonly url=`${API_BASE_URL}/courses`;
 list(query:Record<string,string|number>={}){let params=new HttpParams();for(const [key,value] of Object.entries(query))if(value!=='')params=params.set(key,String(value));return this.http.get<CoursePage>(this.url,{params,withCredentials:true});}
 get(id:number){return this.http.get<CourseResult>(`${this.url}/${id}`,{withCredentials:true});}
 create(data:CourseInput){return this.http.post<CourseResult>(this.url,data,{withCredentials:true});}
 update(id:number,data:Partial<CourseInput>){return this.http.patch<CourseResult>(`${this.url}/${id}`,data,{withCredentials:true});}
 archive(id:number){return this.http.delete<CourseResult>(`${this.url}/${id}`,{withCredentials:true});}
 restore(id:number){return this.http.post<CourseResult>(`${this.url}/${id}/restore`,null,{withCredentials:true});}
}
