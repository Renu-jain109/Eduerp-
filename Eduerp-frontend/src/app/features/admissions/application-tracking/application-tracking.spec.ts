import '@angular/compiler';
import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PublicAdmissionsService } from '../../../core/services/public-admissions.service';
import { ApplicationTracking } from './application-tracking';

describe('ApplicationTracking', () => {
  const credentials = { application_number: 'APP-' + 'A'.repeat(24), tracking_code: 'a'.repeat(32) };
  const track = vi.fn();
  let injector: EnvironmentInjector;
  let component: ApplicationTracking;

  beforeEach(() => {
    track.mockReset();
    injector = createEnvironmentInjector([FormBuilder, { provide: PublicAdmissionsService, useValue: { track } }], null as unknown as EnvironmentInjector);
    component = runInInjectionContext(injector, () => new ApplicationTracking());
  });
  afterEach(() => injector.destroy());

  it('requires both credentials, displays the approved status, and clears the tracking code', () => {
    component.lookup();
    expect(track).not.toHaveBeenCalled();
    track.mockReturnValue(of({ data: { status: 'approved', student_number: 'STU2026001' } }));
    component.form.setValue(credentials);
    component.lookup();
    expect(track).toHaveBeenCalledWith(credentials.application_number, credentials.tracking_code);
    expect(component.result()?.student_number).toBe('STU2026001');
    expect(component.form.controls.tracking_code.value).toBe('');
  });

  it('clears the previous result when a different lookup fails', () => {
    track.mockReturnValueOnce(of({ data: { status: 'rejected', rejection_reason: 'Example reason' } }))
      .mockReturnValueOnce(throwError(() => ({ error: { message: 'The application number or tracking code does not match.' } })));
    component.form.setValue(credentials);
    component.lookup();
    expect(component.result()?.rejection_reason).toBe('Example reason');
    component.form.setValue({ ...credentials, tracking_code: 'b'.repeat(32) });
    component.lookup();
    expect(component.result()).toBeNull();
    expect(component.error()).toContain('does not match');
  });
});
