import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { ActivityHistory } from './activity-history';

describe('ActivityHistory', () => {
  it('loads the weekly total and keeps ten records per page', () => {
    TestBed.configureTestingModule({ imports: [ActivityHistory], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(ActivityHistory);
    const http = TestBed.inject(HttpTestingController);
    const page = (total: number) => ({ success: true, data: [], pagination: { page: 1, limit: 10, total, totalPages: 0 } });
    http.expectOne(r => r.url.endsWith('/activity-log') && r.params.get('limit') === '10').flush(page(0));
    const weekly = http.expectOne(r => r.url.endsWith('/activity-log') && r.params.get('limit') === '1');
    expect(weekly.request.params.has('date_from')).toBe(true);
    expect(weekly.request.params.has('date_to')).toBe(true);
    weekly.flush(page(4));
    http.expectOne(r => r.url.endsWith('/activity-log/summary')).flush({ success: true, data: { total: 4, today: 1, performers: 2 } });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.activity-metrics article:last-child strong').textContent).toContain('4');
    fixture.componentInstance.apply();
    http.expectOne(r => r.url.endsWith('/activity-log') && r.params.get('limit') === '10').flush(page(0));
    fixture.componentInstance.items.set([{ id: 1, performed_by: 1, performer_name: 'Admin', module: 'students', action: 'created', entity_id: 1, entity_label: 'Student', description: 'Student added', created_at: '2026-11-30T10:00:00Z' }]);
    fixture.detectChanges();
    const menu = fixture.nativeElement.querySelector('.activity-menu') as HTMLElement;
    expect(menu.textContent).toContain('View Details');
    expect(menu.textContent).toContain('View Record');
    expect(menu.textContent).not.toContain('Delete');
    http.verify();
  });
});
