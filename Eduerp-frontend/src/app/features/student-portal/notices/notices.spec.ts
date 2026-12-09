import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Notices } from './notices';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { API_BASE_URL } from '../../../core/api-config';

describe('Notices', () => {
  let component: Notices;
  let fixture: ComponentFixture<Notices>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Notices],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(Notices);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('loads the signed-in recipient feed and marks a notice as read', () => {
    const http = TestBed.inject(HttpTestingController);
    const feed = http.expectOne(API_BASE_URL + '/notices/feed');
    expect(feed.request.withCredentials).toBe(true);
    feed.flush({ data: [{ id: 7, title: 'Announcement', description: 'Details', publish_date: '2026-01-01', priority: 'normal', read_at: null }], read_tracking:true });
    component.markRead(7);
    const read = http.expectOne(API_BASE_URL + '/notices/7/read');
    expect(read.request.method).toBe('POST');
    expect(read.request.withCredentials).toBe(true);
    read.flush({ success:true });
    http.expectOne(API_BASE_URL + '/notices/feed').flush({ data: [], read_tracking:true });
    http.verify();
  });
});
