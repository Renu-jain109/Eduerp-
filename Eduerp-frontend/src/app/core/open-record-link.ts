import { afterNextRender, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { EMPTY, catchError, distinctUntilChanged, map, Observable, of, switchMap } from 'rxjs';

/** Reuse the destination's protected detail API and existing view dialog. */
export function openRecordLink<T>(
  get: (id: number) => Observable<{ success: boolean; data?: T }>,
  open: (record: T) => void,
  showError: (message: string) => void,
): void {
  const route = inject(ActivatedRoute, { optional: true });
  const router = inject(Router, { optional: true });
  const destroyRef = inject(DestroyRef);
  if (!route || !router) return;

  afterNextRender(() => {
    route.queryParamMap.pipe(
      map(params => params.get('record')),
      distinctUntilChanged(),
      switchMap(value => {
        if (value === null) return EMPTY;
        const id = Number(value);
        if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(id)) return of(null);
        return get(id).pipe(map(result => result.success ? result.data : null), catchError(() => of(null)));
      }),
      takeUntilDestroyed(destroyRef),
    ).subscribe(record => {
      if (record) open(record);
      else showError('Unable to open this record. It may have been removed or access may have changed.');
      void router.navigate([], { relativeTo: route, queryParams: { record: null }, queryParamsHandling: 'merge', replaceUrl: true });
    });
  });
}
