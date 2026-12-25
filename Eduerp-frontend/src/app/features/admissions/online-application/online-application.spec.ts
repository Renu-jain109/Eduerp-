import '@angular/compiler';
import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplicationReceipt, PublicAdmissionsService } from '../../../core/services/public-admissions.service';
import { OnlineApplication } from './online-application';
import { AdmissionDocumentDraft } from '../../../core/services/admission-document-draft';
import { SharedDocument, SharedDocumentsService } from '../../../core/services/shared-documents.service';

describe('OnlineApplication', () => {
  const catalog = { programs: [{ id: 1, name: 'Program', department: 'Department' }], years: [{ id: 2, name: 'Admission year' }] };
  const receipt = { application_number: 'APP-' + 'A'.repeat(24), tracking_code: 'a'.repeat(32) };
  let injector: EnvironmentInjector;
  let component: OnlineApplication;
  const api = { options: vi.fn(), submit: vi.fn() };

  beforeEach(() => {
    api.options.mockReset().mockReturnValue(of({ data: catalog }));
    api.submit.mockReset();
    injector = createEnvironmentInjector([FormBuilder, AdmissionDocumentDraft, { provide: SharedDocumentsService, useValue: {} },
      { provide: PublicAdmissionsService, useValue: api }], null as unknown as EnvironmentInjector);
    component = runInInjectionContext(injector, () => new OnlineApplication());
  });
  afterEach(() => injector.destroy());

  function completeForm(): void {
    component.form.patchValue({ full_name: 'Applicant', date_of_birth: '2005-02-01', course_id: 1, academic_year_id: 2,
      email: 'applicant@example.test', mobile: '9876543210', current_address: 'Current address', permanent_address: 'Permanent address',
      gender: 'Not specified', guardian_name: 'Contact', guardian_relationship: 'Guardian', guardian_email: 'guardian@example.test',
      guardian_mobile: '9876543211', emergency_contact_name: 'Emergency contact', emergency_contact_mobile: '9876543212' });
    for (const step of [1, 2, 3]) component.goTo(step);
  }

  function supplyUploads(): void {
    component.draftFiles.draft.set({ id: 'draft-one', token: 'test-only-draft-token' });
    component.draftFiles.documents.set(['photograph','identity_proof','marksheet'].map(category =>
      ({ category, status: 'pending_verification' }) as SharedDocument));
    component.goTo(4);
  }

  it('blocks invalid steps, loads the catalog, and submits only once while awaiting a receipt', () => {
    expect(component.options()).toEqual(catalog);
    component.goTo(1);
    expect(component.step()).toBe(0);
    expect(component.fieldError('full_name')).toBeTruthy();
    completeForm();
    expect(component.step()).toBe(3);
    expect(component.reviewValue('course_id')).toBe('Program');
    component.goTo(4);
    expect(component.step()).toBe(3);
    supplyUploads();
    expect(component.step()).toBe(4);

    const response = new Subject<{ data: ApplicationReceipt }>();
    api.submit.mockReturnValue(response);
    component.submit();
    component.submit();
    expect(api.submit).toHaveBeenCalledTimes(1);
    expect(api.submit).toHaveBeenCalledWith(expect.objectContaining({
      full_name: 'Applicant', date_of_birth: '2005-02-01', course_id: 1, academic_year_id: 2,
      email: 'applicant@example.test', mobile: '9876543210', current_address: 'Current address',
      emergency_contact_name: 'Emergency contact',
      entry_type: 'standard', document_draft_id: 'draft-one', document_draft_token: 'test-only-draft-token',
    }));
    response.next({ data: receipt });
    expect(component.receipt()).toEqual(receipt);
  });

  it('retains the form and returns to the section containing a validation error', () => {
    completeForm();
    supplyUploads();
    api.submit.mockReturnValue(throwError(() => ({ error: { message: 'Check your details.', errors: [{ path: 'email', msg: 'Invalid email.' }] } })));
    component.submit();
    expect(component.step()).toBe(2);
    expect(component.fieldError('email')).toBe('Invalid email.');
    expect(component.form.controls.full_name.value).toBe('Applicant');
    expect(component.receipt()).toBeNull();
  });
});
