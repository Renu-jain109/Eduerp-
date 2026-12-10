import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { EMPTY, expand, map, reduce } from 'rxjs';
import { API_BASE_URL } from '../api-config';
export type AttendanceStatus='present'|'absent'|'late'|'excused';
export interface TeachingAllocation {id:number;faculty_name:string;subject_name:string;subject_code:string;course_name:string;semester_name:string;section_name:string;academic_year_name:string;batch_name:string|null;}
export interface AttendanceRecord {student_id:number;enrollment_id:string;full_name:string;status:AttendanceStatus;}
export interface AttendanceSession {id:number;allocation_id:number;session_date:string;session_status:'active'|'archived';faculty_name:string;subject_name:string;subject_code:string;course_id:number;course_name:string;semester_id:number;semester_name:string;section_id:number;section_name:string;academic_year_id:number;academic_year_name:string;batch_name:string|null;recorded:number;present:number;absent:number;late:number;excused:number;records?:AttendanceRecord[];}
export interface SubjectStudentAttendance {student_id:number;enrollment_id:string;full_name:string;total_classes:number;attended:number;percentage:number;eligible:boolean;}
export interface RosterStudent {id:number;student_id:string;full_name:string;}
export interface AttendanceSummary {sessions:number;records:number;present:number;absent:number;late:number;excused:number;percentage:number|null;}
export interface AttendanceCorrection {id:number;student_id:number;previous_status:AttendanceStatus;new_status:AttendanceStatus;reason:string;changed_by:number;changed_at:string;}
interface Page<T>{success:boolean;data:T[];pagination:{page:number;limit:number;total:number;totalPages:number};}
@Injectable({providedIn:'root'}) export class AttendanceService {
  private readonly http=inject(HttpClient);private readonly url=`${API_BASE_URL}/attendance`;
  private params(query:Record<string,string|number>){let p=new HttpParams();for(const [k,v] of Object.entries(query))if(v!=='')p=p.set(k,String(v));return p;}
  list(query:Record<string,string|number>){return this.http.get<Page<AttendanceSession>>(`${this.url}/sessions`,{params:this.params(query),withCredentials:true});}
  report(query:Record<string,string|number>){const get=(page:number)=>this.http.get<Page<AttendanceSession>>(`${this.url}/report`,{params:this.params({...query,page,limit:100}),withCredentials:true}).pipe(map(r=>{if(!r.success||!Array.isArray(r.data)||!r.pagination||!Number.isInteger(r.pagination.page)||!Number.isInteger(r.pagination.totalPages))throw new Error('Invalid report response.');return r;}));return get(1).pipe(expand(r=>r.pagination.page<r.pagination.totalPages?get(r.pagination.page+1):EMPTY),reduce((all:AttendanceSession[],r)=>all.concat(r.data),[]));}
  summary(query:Record<string,string|number>){return this.http.get<{success:boolean;data:AttendanceSummary}>(`${this.url}/summary`,{params:this.params(query),withCredentials:true});}
  subjectStudents(subjectId:number,academicYearId:number,sectionId?:number,courseId?:number){return this.http.get<{success:boolean;data:SubjectStudentAttendance[]}>(`${this.url}/subject/${subjectId}`,{params:this.params({academicYearId,...(sectionId?{sectionId}:{}),...(courseId?{courseId}:{})}),withCredentials:true});}
  get(id:number){return this.http.get<{success:boolean;data:AttendanceSession}>(`${this.url}/sessions/${id}`,{withCredentials:true});}
  corrections(id:number){return this.http.get<{success:boolean;data:AttendanceCorrection[]}>(`${this.url}/sessions/${id}/corrections`,{withCredentials:true});}
  roster(id:number){return this.http.get<{success:boolean;data:RosterStudent[]}>(`${this.url}/roster`,{params:this.params({allocation_id:id}),withCredentials:true});}
  allocations(query:Record<string,string|number>){const get=(page:number)=>this.http.get<Page<TeachingAllocation>>(`${this.url}/allocations`,{params:this.params({...query,page,limit:100}),withCredentials:true});return get(1).pipe(expand(r=>r.pagination.page<r.pagination.totalPages?get(r.pagination.page+1):EMPTY),reduce((all:TeachingAllocation[],r)=>all.concat(r.data),[]));}
  create(allocation_id:number,session_date:string,records:{student_id:number;status:AttendanceStatus}[],timetable_entry_id?:number){return this.http.post<{success:boolean;data:AttendanceSession}>(`${this.url}/sessions`,{allocation_id,session_date,records,...(timetable_entry_id ? {timetable_entry_id} : {})},{withCredentials:true});}
  update(id:number,records:{student_id:number;status:AttendanceStatus}[],reason:string){return this.http.patch<{success:boolean;data:AttendanceSession}>(`${this.url}/sessions/${id}`,{records,reason},{withCredentials:true});}
  setStatus(id:number,action:'archive'|'restore'){return this.http.post<{success:boolean;message:string}>(`${this.url}/sessions/${id}/${action}`,null,{withCredentials:true});}
}
