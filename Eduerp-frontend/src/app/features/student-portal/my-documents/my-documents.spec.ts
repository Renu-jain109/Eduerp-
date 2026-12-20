import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { apiCredentialsInterceptor } from '../../../core/interceptors/api-credentials.interceptor';
import { MyDocuments } from './my-documents';

describe('Student My Documents', () => {
  it('lists own documents from the nested API response, searches, and requests files as blobs', () => {
    TestBed.configureTestingModule({
      imports: [MyDocuments],
      providers: [provideRouter([]), provideHttpClient(withInterceptors([apiCredentialsInterceptor])), provideHttpClientTesting()],
    });
    const f = TestBed.createComponent(MyDocuments); const http = TestBed.inject(HttpTestingController); const c = f.componentInstance;
    const response = {
      success: true,
      data: {
        data: [{ id: 13, student_id: 45, category: 'marksheet', original_filename: 'demo_doc_2.pdf', mime_type: 'application/pdf', byte_size: 2048, uploaded_at: '2026-12-11T11:12:18.000Z', status: 'verified' }],
        counts: { verified: 1 },
        pagination: { total: 1 },
      },
    };
    f.detectChanges();
    const list = http.expectOne(r => r.url.endsWith('/documents'));
    expect(list.request.withCredentials).toBe(true);
    expect(list.request.params.keys()).toEqual(['limit']);
    expect(list.request.params.get('limit')).toBe('100');
    list.flush(response);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('demo_doc_2.pdf');
    expect(f.nativeElement.textContent).toContain('Marksheet');
    c.search.set('demo'); c.load();
    const search = http.expectOne(r => r.url.endsWith('/documents'));
    expect(search.request.params.get('search')).toBe('demo');
    search.flush(response);
    for (const disposition of ['preview', 'download'] as const) {
      c.open(c.rows()[0], disposition);
      const file = http.expectOne(r => r.url.endsWith(`/documents/13/${disposition}`));
      expect(file.request.responseType).toBe('blob');
      file.flush(new Blob(['x']), { status: 500, statusText: 'x' });
    }
    expect(c.toast()).toContain('Could not open');
    http.verify();
  });
});
