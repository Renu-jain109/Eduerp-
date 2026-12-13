import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { API_BASE_URL } from '../../../core/api-config';

@Component({
  imports: [CommonModule],
  selector: 'app-study-materials',
  styleUrl: './study-materials.css',
  templateUrl: './study-materials.html',
})
export class StudyMaterials {
  private readonly http=inject(HttpClient);
  private readonly base=`${API_BASE_URL}/study-materials/student`;
  readonly rows=signal<{id:number;title:string;description:string|null;subject_name:string;original_filename:string}[]>([]);
  readonly loading=signal(false); readonly error=signal(''); readonly downloading=signal<number|null>(null);
  constructor(){this.load();}
  load():void{this.loading.set(true);this.error.set('');this.http.get<{data:{id:number;title:string;description:string|null;subject_name:string;original_filename:string}[]}>(this.base,{withCredentials:true}).subscribe({next:r=>{this.rows.set(r.data);this.loading.set(false);},error:()=>{this.loading.set(false);this.error.set('Unable to load study materials.');}});}
  download(id:number,filename:string):void{this.downloading.set(id);this.error.set('');this.http.get(`${this.base}/${id}/download`,{withCredentials:true,responseType:'blob'}).subscribe({next:data=>{const url=URL.createObjectURL(data);const link=document.createElement('a');link.href=url;link.download=filename;link.click();URL.revokeObjectURL(url);this.downloading.set(null);},error:()=>{this.downloading.set(null);this.error.set('Unable to download this material.');}});}
}
