import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AcademicRequests } from './academic-requests';

describe('Student Academic Requests', () => {
  it('creates a request with own data only and shows server errors', () => {
    TestBed.configureTestingModule({ imports: [AcademicRequests], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(AcademicRequests);
    const http = TestBed.inject(HttpTestingController);
    const c = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/requests/options')).flush({ data: { types: [{ id: 1, name: 'Bonafide Certificate', description: null, icon: null, default_priority: 'normal', sla_days: 3 }], priorities: [] } });
    http.expectOne(r => r.url.endsWith('/student-services/requests')).flush({ data: { data: [], summary: { total: 0, open: 0, approved: 0, rejected: 0 } } });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('not raised any requests');
    c.openForm(); c.patch({ subject: 'ab' }); c.save();
    expect(c.formError()).toContain('3 characters');
    c.patch({ subject: 'Bonafide for bank' }); c.save();
    const req = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/student-services/requests'));
    expect(req.request.body).toEqual({ type_id: 1, subject: 'Bonafide for bank', description: undefined, priority: undefined });
    expect('student_id' in req.request.body).toBe(false);
    req.flush({ success: false, message: 'You already have an open request.' }, { status: 409, statusText: 'Conflict' });
    expect(c.formError()).toContain('already');
  });
});
