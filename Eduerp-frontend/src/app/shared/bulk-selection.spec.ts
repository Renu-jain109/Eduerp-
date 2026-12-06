import { of, throwError } from 'rxjs';
import { BulkSelection } from './bulk-selection';

describe('BulkSelection', () => {
  const records = [{ id: 1, name: 'First', status: 'active' }, { id: 2, name: 'Second', status: 'active' }, { id: 3, name: 'Third', status: 'inactive' }];
  it('selects, clears and restricts actions to eligible statuses', () => {
    const bulk = new BulkSelection(); bulk.all(records);
    expect(bulk.eligible(records, 'archive').length).toBe(2); expect(bulk.eligible(records, 'restore').length).toBe(1);
    bulk.toggle(1); expect(bulk.selected(1)).toBe(false); bulk.clear(); expect(bulk.ids()).toEqual([]);
  });
  it('reports individual failures and refreshes after requests finish', () => {
    const bulk = new BulkSelection(); bulk.all(records); vi.spyOn(window, 'confirm').mockReturnValue(true); const refresh = vi.fn();
    bulk.run(records, 'archive', item => item.id === 1 ? of({ success: true }) : throwError(() => ({ error: { message: 'Dependency exists' } })), refresh);
    expect(bulk.report()).toContain('1 succeeded; 1 failed'); expect(bulk.report()).toContain('Second: Dependency exists');
    expect(refresh).toHaveBeenCalledOnce(); expect(bulk.ids()).toEqual([]);
  });
});
