import '@angular/compiler';
import { HttpClient } from '@angular/common/http';
import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { API_BASE_URL } from '../api-config';
import { StudentOperationsService } from './student-operations.service';

describe('StudentOperationsService', () => {
  it('sends all nine authenticated requests with the backend parameter names', () => {
    const http = { get: vi.fn(() => of({})), post: vi.fn(() => of({})) };
    const injector = createEnvironmentInjector(
      [{ provide: HttpClient, useValue: http }],
      null as unknown as EnvironmentInjector,
    );
    try {
      const service = runInInjectionContext(injector, () => new StudentOperationsService());
      const root = API_BASE_URL + '/students';
      const credentials = { withCredentials: true };
      const requestFilters = { search: 'sample', status: 'pending_review', page: 2 };
      const reportFilters = { course_id: 1, academic_year_id: 2 };
      const rows = [{ full_name: 'Fixture', course_id: '1' }];
      const operationId = '19c1937e-d72a-4520-9ae6-d1bb8e53d4bb';

      service.listRequests(requestFilters);
      service.approveRequest(6);
      service.rejectRequest(7, 'Missing eligibility');
      service.validateImport(rows);
      service.submitImport(rows, 'students.csv', operationId);
      service.importHistory(3);
      service.programEnrollment(reportFilters);
      service.academicYearComparison(reportFilters, true);
      service.recentReports(4);

      expect(http.get.mock.calls).toEqual([
        [root + '/admission-requests', { ...credentials, params: requestFilters }],
        [root + '/imports', { ...credentials, params: { page: 3, limit: 5 } }],
        [root + '/reports/recent', { ...credentials, params: { page: 4, limit: 5 } }],
      ]);
      expect(http.post.mock.calls).toEqual([
        [root + '/admission-requests/6/approve', {}, credentials],
        [root + '/admission-requests/7/reject', { reason: 'Missing eligibility' }, credentials],
        [root + '/imports/validate', { rows }, credentials],
        [root + '/imports', { rows, file_name: 'students.csv', operation_id: operationId }, credentials],
        [root + '/reports/program-enrollment', { ...reportFilters, save: false }, credentials],
        [root + '/reports/academic-year-comparison', { ...reportFilters, save: true }, credentials],
      ]);
    } finally {
      injector.destroy();
    }
  });
});
