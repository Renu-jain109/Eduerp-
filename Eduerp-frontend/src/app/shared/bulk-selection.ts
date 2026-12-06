import { signal } from '@angular/core';
import { Observable, catchError, forkJoin, map, of } from 'rxjs';

export interface BulkItem { id: number; status?: string; name?: string; is_current?: boolean | number; }
type Result = { success: boolean; message?: string };
export class BulkSelection {
  readonly ids = signal<number[]>([]);
  readonly busy = signal(false);
  readonly report = signal('');
  selected(id: number): boolean { return this.ids().includes(id); }
  toggle(id: number): void { if (!this.busy()) this.ids.update(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]); }
  all(items: BulkItem[]): void { if (!this.busy()) this.ids.set(items.map(item => item.id)); }
  clear(): void { this.ids.set([]); }
  eligible(items: BulkItem[], action: 'archive' | 'restore'): BulkItem[] { return items.filter(item => this.selected(item.id) && item.status === (action === 'archive' ? 'active' : 'inactive') && !(action === 'restore' && item.is_current)); }
  run(items: BulkItem[], action: 'archive' | 'restore', request: (item: BulkItem) => Observable<Result>, refresh: () => void): void {
    const targets = this.eligible(items, action);
    if (this.busy() || !targets.length || !window.confirm(action === 'archive' ? 'Archive ' + targets.length + ' selected active record(s)?' : 'Restore ' + targets.length + ' selected inactive record(s)?')) return;
    this.busy.set(true); this.report.set('');
    forkJoin(targets.map(item => request(item).pipe(map(result => ({ item, error: result.success ? '' : result.message || 'Request failed.' })), catchError(error => of({ item, error: error.error?.message || 'Request failed.' })) ))).subscribe(results => {
      const failures = results.filter(result => result.error);
      this.report.set((results.length - failures.length) + ' succeeded; ' + failures.length + ' failed.' + (failures.length ? ' ' + failures.map(result => (result.item.name || ('Record ' + result.item.id)) + ': ' + result.error).join('; ') : ''));
      this.ids.set([]); this.busy.set(false); refresh();
    });
  }
}

