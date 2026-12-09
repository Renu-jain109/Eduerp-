import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from '../api-config';
import { NoticeService } from './notice.service';

describe('NoticeService', () => {
  it('sends targeting and expiry with the authenticated admin session', () => {
    TestBed.configureTestingModule({ providers:[provideHttpClient(),provideHttpClientTesting()] });
    const service = TestBed.inject(NoticeService);
    const http = TestBed.inject(HttpTestingController);
    const targets = { department_ids:[5],course_ids:[2],identity_ids:[8],expires_at:'2027-04-01T12:00' };
    service.saveTargeting(7,targets).subscribe();
    const request = http.expectOne(API_BASE_URL + '/notices/7/targeting');
    expect(request.request.method).toBe('PUT');
    expect(request.request.withCredentials).toBe(true);
    expect(request.request.body).toEqual(targets);
    request.flush({ success:true });
    http.verify();
  });
});
