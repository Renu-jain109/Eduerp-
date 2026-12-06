import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Designations } from './designations';

describe('Designations', () => {
  it('requires supported categories and positive whole ranks while preserving legacy categories on edit', () => {
    TestBed.configureTestingModule({ imports: [Designations], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const fixture=TestBed.createComponent(Designations), component=fixture.componentInstance;
    component.form.controls.category.setValue('Research'); expect(component.categoryValid()).toBe(true);
    component.form.controls.category.setValue('Unrecognised'); expect(component.categoryValid()).toBe(false);
    component.form.controls.hierarchy_rank.setValue('1.5'); expect(component.form.controls.hierarchy_rank.invalid).toBe(true);
    component.form.controls.hierarchy_rank.setValue('0'); expect(component.form.controls.hierarchy_rank.invalid).toBe(true);
    component.form.controls.hierarchy_rank.setValue('1'); expect(component.form.controls.hierarchy_rank.valid).toBe(true);
    component.form.controls.hierarchy_rank.setValue(''); expect(component.form.controls.hierarchy_rank.valid).toBe(true);
    component.selected.set({id:1,code:'OLD',name:'Legacy',category:'unclassified',hierarchy_rank:null,academic_level:null,description:null,status:'active',assigned_faculty:0});
    component.form.controls.category.setValue('unclassified'); expect(component.categoryValid()).toBe(true);
    component.form.controls.category.setValue('another legacy'); expect(component.categoryValid()).toBe(false);
    const input=document.createElement('input'); input.value='prof'; component.uppercaseCode({target:input} as unknown as Event);
    expect(component.form.controls.code.value).toBe('PROF'); expect(component.form.controls.status.value).toBe('active');
  });
  it('loads a ten-record page and applies search and status filters', () => {
    TestBed.configureTestingModule({ imports: [Designations], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const http=TestBed.inject(HttpTestingController), fixture=TestBed.createComponent(Designations);
    fixture.detectChanges();
    const initial=http.expectOne(r=>r.url.endsWith('/designations'));
    expect(initial.request.params.get('limit')).toBe('10');
    initial.flush({success:true,data:[],pagination:{page:1,limit:10,total:0,totalPages:0}});
    http.expectOne(r=>r.url.endsWith('/summary')).flush({success:true,data:{total:0,active:0,inactive:0,assigned_faculty:0}});
    http.expectOne(r=>r.url.endsWith('/categories')).flush({success:true,data:[]});
    fixture.componentInstance.search.set('professor'); fixture.componentInstance.status.set('active'); fixture.componentInstance.apply();
    const filtered=http.expectOne(r=>r.url.endsWith('/designations'));
    expect(filtered.request.params.get('search')).toBe('professor'); expect(filtered.request.params.get('status')).toBe('active');
    filtered.flush({success:true,data:[],pagination:{page:1,limit:10,total:0,totalPages:0}}); http.verify();
  });
});
