import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ActivityLogService } from '../../core/services/activity-log.service';
import { AuditLogs } from './audit-logs';

function render(failed: number | null) {
  const api = {
    list: vi.fn().mockReturnValue(of({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 1 } })),
    summary: vi.fn().mockReturnValue(of({ success: true, data: { total: 400, today: 3, performers: 2, failed } })),
    filters: vi.fn().mockReturnValue(of({ success: true, data: { modules: [], actions: [], roles: ['unknown', 'admin', 'faculty', 'student'], statuses: [], outcome_tracking: true } })),
    exportLogs: vi.fn(),
  };
  TestBed.configureTestingModule({ imports: [AuditLogs], providers: [{ provide: ActivityLogService, useValue: api }] });
  const fixture = TestBed.createComponent(AuditLogs);
  fixture.detectChanges();
  const card = fixture.nativeElement.querySelector('.summary-card.danger') as HTMLElement;
  return { fixture, card, api };
}

describe('AuditLogs Failed Operations card', () => {
  it('shows the alert styling inline, so global admin card rules cannot hide it, when failures exist', () => {
    const { card } = render(397);
    expect(card.classList.contains('is-alert')).toBe(true);
    expect(card.style.borderColor).not.toBe('');
    expect(card.style.background).toContain('gradient');
    expect(card.style.boxShadow).toContain('inset');
    expect(card.textContent).toContain('397');
  });

  it('keeps the normal appearance when the count is zero or unavailable', () => {
    for (const failed of [0, null]) {
      TestBed.resetTestingModule();
      const { card } = render(failed);
      expect(card.classList.contains('is-alert')).toBe(false);
      expect(card.getAttribute('style') ?? '').toBe('');
    }
  });

  it('lists the roles the API offers in the Role filter, with an All Roles choice', () => {
    TestBed.resetTestingModule();
    const { fixture } = render(0);
    const options = Array.from(fixture.nativeElement.querySelectorAll('#audit-role option') as NodeListOf<HTMLOptionElement>).map(o => o.value);
    expect(options).toEqual(['', 'unknown', 'admin', 'faculty', 'student']);
    expect(options).not.toContain('parent');
  });
});
