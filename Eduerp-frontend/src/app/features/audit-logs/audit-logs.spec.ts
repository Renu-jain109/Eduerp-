import '@angular/compiler';
import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityLogService } from '../../core/services/activity-log.service';
import { ActivityLogQuery } from '../../core/models/activity-log.model';
import { AuditLogs } from './audit-logs';

describe('AuditLogs', () => {
  let injector: EnvironmentInjector;
  let component: AuditLogs;
  const filters = {
    modules: ['departments', 'authentication'], actions: ['created', 'updated'],
    roles: ['admin', 'faculty'], statuses: ['unknown'], outcome_tracking: false,
  };
  const api = { list: vi.fn(), summary: vi.fn(), filters: vi.fn(), exportLogs: vi.fn() };

  beforeEach(() => {
    vi.useFakeTimers();
    api.list.mockReset().mockImplementation((query: ActivityLogQuery) => of({
      success: true, data: [], pagination: { page: query.page, limit: 10, total: 21, totalPages: 3 },
    }));
    api.summary.mockReset().mockReturnValue(of({ success: true, data: { total: 21, today: 4, performers: 2, failed: null } }));
    api.filters.mockReset().mockReturnValue(of({ success: true, data: filters }));
    api.exportLogs.mockReset();
    injector = createEnvironmentInjector([{ provide: ActivityLogService, useValue: api }], null as unknown as EnvironmentInjector);
    component = runInInjectionContext(injector, () => new AuditLogs());
    component.ngOnInit();
  });

  afterEach(() => {
    injector.destroy();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('loads authoritative summary counts and options, with unavailable outcomes shown as null', async () => {
    await vi.advanceTimersByTimeAsync(250);
    expect([component.totalActivities(), component.todayActivities(), component.totalPerformers(), component.failedActivities()])
      .toEqual([21, 4, 2, null]);
    expect(component.filterOptions()).toEqual(filters);
    expect(component.totalPages()).toBe(3);
    component.nextPage();
    await vi.advanceTimersByTimeAsync(250);
    expect([component.startRecord(), component.endRecord()]).toEqual([11, 20]);
    component.previousPage();
    await vi.advanceTimersByTimeAsync(250);
    expect(component.page()).toBe(1);
    component.refresh();
    expect(api.summary).toHaveBeenCalledTimes(2);
    expect(api.filters).toHaveBeenCalledTimes(2);
  });

  it('sends each tab and all filters, supports custom dates and sorting, and clears filters', async () => {
    for (const tab of component.tabs) {
      component.selectCategory(tab.id);
      await vi.advanceTimersByTimeAsync(250);
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ category: tab.id || undefined, page: 1 }));
    }
    component.updateSearch('  review  ');
    component.updateModule('authentication');
    component.updateRole('faculty');
    component.updateAction('created');
    component.updateStatus('unknown');
    component.updateDateRange('custom');
    component.updateCustomDate('from', '2026-11-30');
    component.updateCustomDate('to', '2026-12-08');
    component.toggleSort();
    await vi.advanceTimersByTimeAsync(250);
    expect(api.list).toHaveBeenLastCalledWith({
      search: 'review', module: 'authentication', role: 'faculty', action: 'created', status: 'unknown',
      category: 'authentication', date_from: '2026-11-30', date_to: '2026-12-08',
      page: 1, limit: 10, sortBy: 'created_at', sortOrder: 'asc',
    });
    component.clearFilters();
    await vi.advanceTimersByTimeAsync(250);
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({
      search: '', module: '', role: '', action: '', status: '', date_from: '', date_to: '', page: 1,
    }));
  });

  it('downloads export results using the selected filters without passing pagination', async () => {
    await vi.advanceTimersByTimeAsync(250);
    component.nextPage();
    await vi.advanceTimersByTimeAsync(250);
    component.selectCategory('security');
    component.updateModule('user-accounts');
    const csv = new Blob(['Audit CSV'], { type: 'text/csv' });
    api.exportLogs.mockReturnValue(of(csv));
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const link = { href: '', download: '', click: vi.fn() };
    vi.stubGlobal('document', { createElement: () => link });
    component.exportLogs();
    const params = api.exportLogs.mock.lastCall?.[0];
    expect(params).toMatchObject({ category: 'security', module: 'user-accounts' });
    expect(params).not.toHaveProperty('page');
    expect(params).not.toHaveProperty('limit');
    expect(create).toHaveBeenCalledWith(csv);
    expect(link.download).toBe('eduerp-audit-logs.csv');
    expect(link.click).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1000);
    expect(revoke).toHaveBeenCalledWith('blob:test');

    api.exportLogs.mockReturnValue(throwError(() => ({ status: 429 })));
    component.exportLogs();
    expect(component.exportError()).toContain('Too many exports');
    expect(component.exporting()).toBe(false);
  });
});
