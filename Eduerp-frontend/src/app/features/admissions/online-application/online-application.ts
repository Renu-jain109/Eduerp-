import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AdmissionDocumentDraft } from '../../../core/services/admission-document-draft';
import { DOCUMENT_TYPES, ENTRY_TYPES, DocumentCategory, requiredDocuments } from '../../../core/services/shared-documents.service';
import {
  ApplicationReceipt, PublicAdmissionOptions, PublicAdmissionsService,
} from '../../../core/services/public-admissions.service';

const requiredText = Validators.pattern(/\S/);
const phone = Validators.pattern(/^\+?(?:[ ().-]*\d){7,15}[ ().-]*$/);
const today = new Date().toISOString().slice(0, 10);

function birthDate(control: AbstractControl<string>): ValidationErrors | null {
  const value = control.value;
  if (!value) return null;
  const date = new Date(value + 'T00:00:00Z');
  return value >= '1000-01-01' && value <= today && !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value ? null : { date: true };
}

interface AdmissionField {
  key: keyof OnlineApplication['form']['controls'];
  label: string;
  type: 'text' | 'date' | 'program' | 'year' | 'email' | 'tel' | 'textarea';
  max?: number;
  required?: boolean;
}

@Component({
  imports: [ReactiveFormsModule, RouterLink],
  providers: [AdmissionDocumentDraft],
  selector: 'app-online-application',
  styleUrls: ['../admissions.css', './online-application.css'],
  templateUrl: './online-application.html',
})
export class OnlineApplication {
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly admissions = inject(PublicAdmissionsService);
  private readonly destroyRef = inject(DestroyRef);
  readonly draftFiles = inject(AdmissionDocumentDraft);
  readonly documentLabels = DOCUMENT_TYPES;
  readonly entryTypes = Object.entries(ENTRY_TYPES);
  readonly documentTypes = computed<DocumentCategory[]>(() => [...requiredDocuments(this.draftFiles.entryType()), 'supporting']);

  readonly form = this.fb.group({
    full_name: ['', [Validators.required, requiredText, Validators.maxLength(150)]],
    date_of_birth: ['', [Validators.required, birthDate]],
    gender: ['', [Validators.required, requiredText, Validators.maxLength(32)]],
    course_id: [0, Validators.min(1)],
    academic_year_id: [0, Validators.min(1)],
    previous_qualification: ['', Validators.maxLength(150)],
    previous_institution: ['', Validators.maxLength(150)],
    email: ['', [Validators.required, Validators.email, Validators.maxLength(254)]],
    mobile: ['', [Validators.required, phone, Validators.maxLength(32)]],
    current_address: ['', [Validators.required, requiredText, Validators.maxLength(500)]],
    permanent_address: ['', [Validators.required, requiredText, Validators.maxLength(500)]],
    guardian_name: ['', [Validators.required, requiredText, Validators.maxLength(150)]],
    guardian_relationship: ['', [Validators.required, requiredText, Validators.maxLength(64)]],
    guardian_email: ['', [Validators.required, Validators.email, Validators.maxLength(254)]],
    guardian_mobile: ['', [Validators.required, phone, Validators.maxLength(32)]],
    emergency_contact_name: ['', [Validators.required, requiredText, Validators.maxLength(150)]],
    emergency_contact_mobile: ['', [Validators.required, phone, Validators.maxLength(10), Validators.minLength(10)]],
  });

  readonly steps = ['Personal', 'Academic', 'Contact & guardian', 'Documents', 'Review'];
  readonly fields: readonly (readonly AdmissionField[])[] = [
    [
      { key: 'full_name', label: 'Full name', type: 'text', max: 150, required: true },
      { key: 'date_of_birth', label: 'Date of birth', type: 'date', required: true },
      { key: 'gender', label: 'Gender', type: 'text', max: 32, required: true },
    ],
    [
      { key: 'course_id', label: 'Program', type: 'program', required: true },
      { key: 'academic_year_id', label: 'Admission year', type: 'year', required: true },
      { key: 'previous_qualification', label: 'Previous qualification', type: 'text', max: 150 },
      { key: 'previous_institution', label: 'Previous institution', type: 'text', max: 150 },
    ],
    [
      { key: 'email', label: 'Email address', type: 'email', max: 254, required: true },
      { key: 'mobile', label: 'Mobile number', type: 'tel', max: 32, required: true },
      { key: 'current_address', label: 'Current address', type: 'textarea', max: 500, required: true },
      { key: 'permanent_address', label: 'Permanent address', type: 'textarea', max: 500, required: true },
      { key: 'guardian_name', label: 'Guardian or nominated contact name', type: 'text', max: 150, required: true },
      { key: 'guardian_relationship', label: 'Relationship', type: 'text', max: 64, required: true },
      { key: 'guardian_email', label: 'Guardian email', type: 'email', max: 254, required: true },
      { key: 'guardian_mobile', label: 'Guardian mobile', type: 'tel', max: 32, required: true },
      { key: 'emergency_contact_name', label: 'Emergency contact name', type: 'text', max: 150, required: true },
      { key: 'emergency_contact_mobile', label: 'Emergency contact number', type: 'tel', max: 32, required: true },
    ],
  ];
  readonly step = signal(0);
  readonly options = signal<PublicAdmissionOptions | null>(null);
  readonly optionsLoading = signal(false);
  readonly optionsError = signal('');
  readonly submitting = signal(false);
  readonly submitError = signal('');
  readonly serverErrors = signal<Record<string, string>>({});
  readonly receipt = signal<ApplicationReceipt | null>(null);
  readonly hasOpenIntake = computed(() => !!this.options()?.programs.length && !!this.options()?.years.length);
  readonly today = today;

  constructor() {
    this.loadOptions();
  }

  loadOptions(): void {
    if (this.optionsLoading()) return;
    this.optionsLoading.set(true);
    this.optionsError.set('');
    this.admissions.options().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ data }) => {
        this.options.set(data);
        this.optionsLoading.set(false);
        if (!this.hasOpenIntake()) this.optionsError.set('There are no programs and admission years currently open.');
      },
      error: error => {
        this.optionsLoading.set(false);
        this.optionsError.set(error.error?.message || 'Could not load admission options. Please try again.');
      },
    });
  }

  goTo(step: number): void {
    if (this.submitting() || step < 0 || step >= this.steps.length || step > this.step() + 1) return;
    if (step > this.step() && (!this.validateStep(this.step()) || (this.step() === 1 && !this.hasOpenIntake()))) return;
    if (step === 4 && (this.draftFiles.busy() || this.draftFiles.missing(false).length)) return;
    this.step.set(step);
  }

  fieldError(key: keyof typeof this.form.controls): string {
    const control = this.form.controls[key];
    const serverError = this.serverErrors()[key];
    if (serverError) return serverError;
    if (!control.touched || !control.invalid) return '';
    if (control.hasError('email')) return 'Enter a valid email address.';
    if (control.hasError('date')) return 'Enter a valid date of birth.';
    if (control.hasError('min')) return 'Select an available option.';
    if (control.hasError('maxlength')) return 'This value is too long.';
    if (control.hasError('pattern') && key.includes('mobile')) return 'Enter a phone number with 7 to 15 digits.';
    return 'Enter a value for this field.';
  }

  clearFieldError(key: string): void {
    if (!this.serverErrors()[key]) return;
    const errors = { ...this.serverErrors() };
    delete errors[key];
    this.serverErrors.set(errors);
  }

  reviewValue(key: keyof typeof this.form.controls): string | number {
    const value = this.form.controls[key].value;
    if (key === 'course_id') return this.options()?.programs.find(program => program.id === value)?.name ?? '';
    if (key === 'academic_year_id') return this.options()?.years.find(year => year.id === value)?.name ?? '';
    return value;
  }

  submit(): void {
    if (this.step() !== this.steps.length - 1 || this.submitting() || this.receipt()) return;
    const invalid = this.fields.findIndex((_, index) => !this.validateStep(index));
    if (invalid !== -1) {
      this.step.set(invalid);
      return;
    }
    if (!this.hasOpenIntake()) return;
    const draft = this.draftFiles.draft();
    if (!draft?.token || this.draftFiles.busy() || this.draftFiles.missing(false).length) {
      this.step.set(3);
      this.submitError.set('Upload all required documents before submitting.');
      return;
    }
    const application: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(this.form.getRawValue())) {
      const cleaned = typeof value === 'string' ? value.trim() : value;
      if (cleaned !== '') application[key] = cleaned;
    }
    application['entry_type'] = this.draftFiles.entryType();
    application['document_draft_id'] = draft.id;
    application['document_draft_token'] = draft.token;
    this.submitting.set(true);
    this.submitError.set('');
    this.serverErrors.set({});
    this.admissions.submit(application).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ data }) => {
        this.submitting.set(false);
        this.receipt.set(data);
        this.form.reset();
        this.draftFiles.reset();
      },
      error: error => {
        this.submitting.set(false);
        const fieldErrors = error.error?.errors;
        if (Array.isArray(fieldErrors)) {
          this.serverErrors.set(Object.fromEntries(fieldErrors.map(({ path, msg }) => [path, msg])));
          const target = this.fields.findIndex(group => group.some(field => !!this.serverErrors()[field.key]));
          if (target !== -1) this.step.set(target);
        }
        this.submitError.set(error.error?.message || 'Could not submit your application. Please try again.');
      },
    });
  }

  private validateStep(index: number): boolean {
    const group = this.fields[index] ?? [];
    for (const field of group) this.form.controls[field.key].markAsTouched();
    return group.every(field => this.form.controls[field.key].valid && !this.serverErrors()[field.key]);
  }
}
