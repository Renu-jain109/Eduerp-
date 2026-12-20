import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { HelpSupport } from './help-support';

describe('Student Help & Support', () => {
  it('sends a support request through the academic requests API and shows the mentor', () => {
    TestBed.configureTestingModule({ imports: [HelpSupport], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const f = TestBed.createComponent(HelpSupport); const http = TestBed.inject(HttpTestingController); const c = f.componentInstance;
    f.detectChanges();
    http.expectOne(r => r.url.endsWith('/requests/options')).flush({ data: { types: [{ id: 1, name: 'Leave Request' }, { id: 5, name: 'Other Institutional Service' }], priorities: [] } });
    http.expectOne(r => r.url.endsWith('/student-services/mentoring')).flush({ data: { mentor: { name: 'Riddhima', status: 'active' } } });
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/student-services/requests')).flush({ data: { data: [], summary: {} } });
    f.detectChanges();
    expect(c.form().type_id).toBe(5);
    expect(f.nativeElement.textContent).toContain('Riddhima');
    c.patch({ subject: 'Wi-Fi login not working' }); c.send();
    const req = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/student-services/requests'));
    expect(req.request.body.type_id).toBe(5);
    req.flush({ data: { id: 1 } });
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/student-services/requests')).flush({ data: { data: [], summary: {} } });
    expect(c.toast()).toContain('sent');
  });
});
