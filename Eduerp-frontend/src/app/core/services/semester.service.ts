import { HttpClient,HttpParams } from '@angular/common/http';
import { Injectable,inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { SemesterDirectoryRecord,SemesterInput,SemesterSummary } from '../models/semester.model';
export interface SemesterPage {success:boolean;data:SemesterDirectoryRecord[];pagination:{page:number;limit:number;total:number;totalPages:number}}
export interface SemesterResult {success:boolean;message?:string;data?:SemesterDirectoryRecord}
@Injectable({providedIn:'root'}) export class SemesterService {
 private readonly http=inject(HttpClient);private readonly url=`${API_BASE_URL}/semesters`;
 list(query:Record<string,string|number>={}){let params=new HttpParams();for(const [key,value] of Object.entries(query))if(value!=='')params=params.set(key,String(value));return this.http.get<SemesterPage>(this.url,{params,withCredentials:true});}
 summary(){return this.http.get<{success:boolean;data:SemesterSummary}>(`${this.url}/summary`,{withCredentials:true});}
 get(id:number){return this.http.get<SemesterResult>(`${this.url}/${id}`,{withCredentials:true});}
 create(data:SemesterInput){return this.http.post<SemesterResult>(this.url,data,{withCredentials:true});}
 update(id:number,data:Partial<SemesterInput>){return this.http.patch<SemesterResult>(`${this.url}/${id}`,data,{withCredentials:true});}
 archive(id:number){return this.http.delete<SemesterResult>(`${this.url}/${id}`,{withCredentials:true});}
 restore(id:number){return this.http.post<SemesterResult>(`${this.url}/${id}/restore`,null,{withCredentials:true});}
}
