import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AcademicYearService } from './academic-year.service';

describe('AcademicYearService', () => {
  it('sends contract query parameters and cookie credentials', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const service = TestBed.inject(AcademicYearService), http = TestBed.inject(HttpTestingController);
    service.list({ status: 'active', is_current: false, page: 1 }).subscribe();
    const req = http.expectOne(request => request.url.endsWith('/academic-years'));
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.params.get('status')).toBe('active');
    expect(req.request.params.get('is_current')).toBe('false');
    req.flush({ success: true, data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } });
    http.verify();
  });
  it('uses the published mutation methods and sends session credentials', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const service = TestBed.inject(AcademicYearService), http = TestBed.inject(HttpTestingController);
    const input = { name: '2026-2027', start_date: '2026-08-01', end_date: '2027-07-31', is_current: false, status: 'active' as const };
    service.create(input).subscribe();
    const create = http.expectOne(request => request.url.endsWith('/academic-years'));
    expect(create.request.method).toBe('POST');
    expect(create.request.withCredentials).toBe(true);
    expect(create.request.body).toEqual(input);
    create.flush({ success: true, message: 'Created', data: { id: 1, ...input } });
    service.update(1, { name: 'Updated' }).subscribe();
    const update = http.expectOne(request => request.url.endsWith('/academic-years/1'));
    expect(update.request.method).toBe('PATCH');
    expect(update.request.withCredentials).toBe(true);
    update.flush({ success: true, message: 'Updated', data: { id: 1, ...input } });
    service.archive(1).subscribe();
    const archive = http.expectOne(request => request.url.endsWith('/academic-years/1'));
    expect(archive.request.method).toBe('DELETE');
    expect(archive.request.withCredentials).toBe(true);
    archive.flush({ success: true, message: 'Archived' });
    http.verify();
  });
});
