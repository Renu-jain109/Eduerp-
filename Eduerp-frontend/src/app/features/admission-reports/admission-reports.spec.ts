import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AdmissionReports } from './admission-reports';
import { Summary, Totals, changePct } from '../../core/services/admission-reports.service';

const totals = (o: Partial<Totals>): Totals => ({
  applications: 0, inReview: 0, verified: 0, admitted: 0, enrolled: 0, rejected: 0, pending: 0, pendingReview: 0, underVerification: 0,
  documentsVerified: 0, scholarships: 0, conversionPct: null, enrollmentPct: null, ...o,
});
const summary = (): Summary => ({
  scope: { academicYear: '2026-2027' },
  totals: totals({ applications: 200, inReview: 150, verified: 120, admitted: 100, enrolled: 80, rejected: 30, pending: 50, pendingReview: 20, underVerification: 30, documentsVerified: 20, conversionPct: 50, enrollmentPct: 40 }),
  previous: { yearName: '2025-2026', totals: totals({ applications: 160, admitted: 90, pending: 60, conversionPct: 56.3, enrollmentPct: 35 }) },
  months: ['2026-08', '2026-09'],
  programs: [{ ...totals({ applications: 200, verified: 120, admitted: 100, enrolled: 80, rejected: 30, pending: 50, conversionPct: 50 }), courseId: 1, code: 'CE', name: 'Computer Engineering', departmentId: 1, trend: [80, 120] }],
  funnel: [
    { key: 'applications', label: 'Applications', count: 200, ratePct: 100 }, { key: 'inReview', label: 'In Review', count: 150, ratePct: 75 },
    { key: 'verified', label: 'Verified', count: 120, ratePct: 60 }, { key: 'admitted', label: 'Admitted', count: 100, ratePct: 50 },
    { key: 'enrolled', label: 'Enrolled', count: 80, ratePct: 40 },
  ],
  scholarships: { available: false },
});

describe('AdmissionReports', () => {
  let fixture: ComponentFixture<AdmissionReports>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [AdmissionReports], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AdmissionReports);
    fixture.detectChanges();
    http.expectOne((r) => r.url.endsWith('/admission-reports/options')).flush({
      success: true, data: {
        years: [{ id: 8, name: '2026-2027', isCurrent: true, startDate: '2026-02-01', endDate: '2027-02-02' }],
        departments: [{ id: 1, code: 'ENG', name: 'Engineering' }], programs: [{ id: 1, code: 'CE', name: 'Computer Engineering', departmentId: 1 }],
        statuses: ['pending_review', 'approved'], scholarshipsAvailable: false,
      },
    });
  });
  afterEach(() => http.verify());

  const flushSummary = () => {
    http.expectOne((r) => r.url.endsWith('/admission-reports/summary')).flush({ success: true, data: summary() });
    fixture.detectChanges();
  };

  it('loads the current academic year and renders figures from the API', () => {
    const req = http.expectOne((r) => r.url.endsWith('/admission-reports/summary'));
    expect(req.request.params.get('academicYearId')).toBe('8');
    req.flush({ success: true, data: summary() });
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Admission Reports');
    expect(text).toContain('200');
    expect(text).toContain('+25%');
    expect(text).toContain('CE');
    expect(text).toContain('Scholarship data not available');
  });

  it('shows no invented scholarship numbers and disables the scholarship filter when tracking is missing', () => {
    flushSummary();
    const select = (fixture.nativeElement as HTMLElement).querySelector<HTMLSelectElement>('select[name="scholarship"]');
    expect(select?.disabled).toBe(true);
    expect(fixture.componentInstance.kpis().map((k) => k.label)).toEqual(['Total Applications', 'Admitted Students', 'Pending Verification', 'Conversion Rate']);
  });

  it('treats a falling pending count as good and computes percentage-point change', () => {
    flushSummary();
    const k = fixture.componentInstance.kpis();
    expect(k[2].delta).toBe('-16.7%');
    expect(k[2].tone).toBe('good');
    expect(k[3].delta).toBe('-6.3 pp');
    expect(k[3].tone).toBe('bad');
  });

  it('rejects an inverted date range without calling the API', () => {
    flushSummary();
    fixture.componentInstance.from = '2026-09-10';
    fixture.componentInstance.to = '2026-09-01';
    fixture.componentInstance.apply();
    expect(fixture.componentInstance.filterError()).toContain('start date');
    http.expectNone((r) => r.url.endsWith('/admission-reports/summary'));
  });

  it('loads applications when the verification tab opens and sends the search filter', () => {
    flushSummary();
    fixture.componentInstance.search = 'priya';
    fixture.componentInstance.apply();
    http.expectOne((r) => r.url.endsWith('/admission-reports/summary')).flush({ success: true, data: summary() });
    fixture.componentInstance.select('verification');
    const req = http.expectOne((r) => r.url.endsWith('/admission-reports/applications'));
    expect(req.request.params.get('search')).toBe('priya');
    req.flush({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } });
  });

  it('computes change percentages only with a previous value', () => {
    flushSummary();
    expect(changePct(125, 100)).toBe(25);
    expect(changePct(5, 0)).toBeNull();
    expect(changePct(5, undefined)).toBeNull();
  });
});
