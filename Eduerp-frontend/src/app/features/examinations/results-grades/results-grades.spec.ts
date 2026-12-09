import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ResultsGrades } from './results-grades';

describe('ResultsGrades (admin)', () => {
  let component: ResultsGrades;
  let fixture: ComponentFixture<ResultsGrades>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ResultsGrades],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(ResultsGrades);
    component = fixture.componentInstance;
    fixture.detectChanges();

    http = TestBed.inject(HttpTestingController);
    // Flush all initial requests (years, courses, scales)
    http.match(() => true).forEach(req => {
      if (req.request.url.includes('/academic-years')) {
        req.flush({ success: true, data: [], pagination: { page: 1, totalPages: 1 } });
      } else if (req.request.url.includes('/courses')) {
        req.flush({ success: true, data: [], pagination: { page: 1, totalPages: 1 } });
      } else if (req.request.url.includes('/results/scales')) {
        req.flush({ success: true, data: [] });
      } else {
        req.flush({ success: true, data: [] });
      }
    });
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('shows empty report state before loading', () => {
    expect(component.reportLoaded()).toBeFalsy();
    expect(component.reportRows().length).toBe(0);
  });

  it('shows error when loadReport called without filters', () => {
    component.loadReport();
    expect(component.reportError()).toBeTruthy();
  });
});
