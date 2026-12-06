import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
import { Designation, DesignationFaculty, DesignationInput, DesignationPage, DesignationSummary } from '../models/designation.model';
@Injectable({providedIn:'root'})
export class DesignationService {
 private http=inject(HttpClient); private url=`${API_BASE_URL}/designations`;
 list(filters:Record<string,string|number>={}) {let params=new HttpParams();for(const [k,v] of Object.entries(filters))if(v!=='' && v!==null && v!==undefined)params=params.set(k,v);return this.http.get<DesignationPage>(this.url,{params,withCredentials:true});}
 summary(){return this.http.get<{success:boolean;data:DesignationSummary}>(`${this.url}/summary`,{withCredentials:true});}
 categories(){return this.http.get<{success:boolean;data:string[]}>(`${this.url}/categories`,{withCredentials:true});}
 faculty(id:number){return this.http.get<{success:boolean;data:DesignationFaculty[]}>(`${this.url}/${id}/faculty`,{withCredentials:true});}
 create(data:DesignationInput){return this.http.post<{success:boolean;data:Designation}>(this.url,data,{withCredentials:true});}
 update(id:number,data:Partial<DesignationInput>){return this.http.patch<{success:boolean;data:Designation}>(`${this.url}/${id}`,data,{withCredentials:true});}
}
