import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import { openRecordLink } from './open-record-link';

describe('record links', () => {
  it('opens the latest matching record and consumes the link without losing other parameters', () => {
    const params = new BehaviorSubject(convertToParamMap({}));
    const route = { queryParamMap: params };
    const navigate = vi.fn().mockResolvedValue(true);
    const first = new Subject<{ success: boolean; data: string }>();
    const second = new Subject<{ success: boolean; data: string }>();
    const get = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const open = vi.fn();
    const error = vi.fn();

    @Component({ template: '' })
    class Destination {
      constructor() { openRecordLink(get, open, error); }
    }

    TestBed.configureTestingModule({ providers: [
      { provide: ActivatedRoute, useValue: route }, { provide: Router, useValue: { navigate } },
    ] });
    const fixture = TestBed.createComponent(Destination);
    fixture.detectChanges();
    params.next(convertToParamMap({ record: '1', status: 'active' }));
    params.next(convertToParamMap({ record: '2', status: 'active' }));
    first.next({ success: true, data: 'Stale record' });
    second.next({ success: true, data: 'Selected record' });
    expect(get.mock.calls).toEqual([[1], [2]]);
    expect(open.mock.calls).toEqual([['Selected record']]);
    expect(navigate).toHaveBeenCalledWith([], { relativeTo: route, queryParams: { record: null }, queryParamsHandling: 'merge', replaceUrl: true });

    params.next(convertToParamMap({ record: 'invalid' }));
    expect(get).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Unable to open'));
  });
});
