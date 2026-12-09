import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from '../api-config';
import { DepartmentService } from './department.service';
import { ParentService } from './parent.service';
import { FacultyService } from './faculty.service';

describe('People portal services', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers:[provideHttpClient(),provideHttpClientTesting()] }));

  it('loads only the signed-in parent’s children', () => {
    const http = TestBed.inject(HttpTestingController);
    TestBed.inject(ParentService).myChildren().subscribe();
    const request = http.expectOne(API_BASE_URL + '/parents/me/children');
    expect(request.request.withCredentials).toBe(true);
    expect(request.request.params.keys()).toEqual([]);
    request.flush({ data:[] });
    http.verify();
  });

  it('loads only the signed-in faculty member’s students', () => {
    const http = TestBed.inject(HttpTestingController);
    TestBed.inject(FacultyService).myStudents().subscribe();
    const request = http.expectOne(API_BASE_URL + '/faculty/me/students');
    expect(request.request.withCredentials).toBe(true);
    expect(request.request.params.keys()).toEqual([]);
    request.flush({ data:[] });
    http.verify();
  });

  it('forwards a department dependency conflict to the caller', () => {
    const http = TestBed.inject(HttpTestingController);
    let status = 0;
    TestBed.inject(DepartmentService).archive(4).subscribe({ error: error => status = error.status });
    const request = http.expectOne(API_BASE_URL + '/departments/4');
    expect(request.request.withCredentials).toBe(true);
    request.flush({ message:'Active dependencies' },{ status:409,statusText:'Conflict' });
    expect(status).toBe(409);
    http.verify();
  });
});
