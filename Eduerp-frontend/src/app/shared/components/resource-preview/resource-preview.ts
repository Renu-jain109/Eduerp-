import { AfterViewInit, Component, ElementRef, OnInit, ViewChild, computed, inject, input, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { FormBuilder, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';

export interface PreviewField { label: string; type?: 'text' | 'email' | 'date' | 'time' | 'number' | 'select' | 'textarea'; required?: boolean; group?: string; options?: readonly string[]; min?: number; }
export interface PreviewConfig { title: string; description: string; action: string; fields: PreviewField[]; columns: string[]; filters?: string[]; summary?: string[]; formNote?: string; tabs?: string[]; tabViews?: { fields: PreviewField[]; columns: string[] }[]; variant?: 'weekly' | 'results' | 'parents' | 'attendance' | 'examinations' | 'accounts' | 'subjects'; }
@Component({ selector: 'app-resource-preview', imports: [ReactiveFormsModule], templateUrl: './resource-preview.html', styleUrl: './resource-preview.css' })
export class ResourcePreview implements OnInit, AfterViewInit {
  readonly config = input.required<PreviewConfig>();
  @ViewChild('formDialog') private readonly dialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('relationshipDialog') private readonly relationshipDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('curriculumDialog') private readonly curriculumDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('activationDialog') private readonly activationDialog?: ElementRef<HTMLDialogElement>;
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute, { optional: true });
  readonly activeTab = signal(0);
  readonly form = signal<FormGroup<Record<string, FormControl<string>>>>(this.fb.group({}));
  readonly fields = computed(() => this.config().tabViews?.[this.activeTab()]?.fields ?? this.config().fields);
  readonly columns = computed(() => this.config().tabViews?.[this.activeTab()]?.columns ?? this.config().columns);
  ngOnInit(): void {
    const controls: Record<string, FormControl<string>> = {};
    const allFields = this.config().tabViews?.flatMap(view => view.fields) ?? this.fields();
    for (const field of allFields) {
      const validators = field.required === false ? [] : [Validators.required];
      if (field.type === 'text' || field.type === 'textarea' || !field.type) validators.push(Validators.pattern(/\S/));
      if (field.type === 'email') validators.push(Validators.email);
      if (field.type === 'number') validators.push(Validators.min(field.min ?? 0));
      controls[field.label] = this.fb.nonNullable.control('', validators);
    }
    this.form.set(this.fb.group(controls));
  }
  ngAfterViewInit(): void { if (this.route?.snapshot.queryParamMap.get('create') === '1') this.openForm(); }
  openForm(): void {
    this.form().reset();
    this.dialog?.nativeElement.showModal();
  }
  get invalidTimeRange(): boolean {
    const controls = this.form().controls;
    const start = controls['Start Time']?.value;
    const end = controls['End Time']?.value;
    return !!start && !!end && end <= start;
  }
  get invalidMarksRange(): boolean {
    const controls = this.form().controls;
    const maximum = controls['Maximum Marks']?.value;
    const passing = controls['Passing Marks']?.value;
    return maximum !== undefined && passing !== undefined && maximum !== '' && passing !== '' && Number(passing) > Number(maximum);
  }
  get invalidScoreRange(): boolean {
    const controls = this.form().controls;
    const maximum = controls['Maximum Marks']?.value;
    const marks = controls['Marks']?.value;
    return maximum !== undefined && marks !== undefined && maximum !== '' && marks !== '' && Number(marks) > Number(maximum);
  }
  get invalidDateRange(): boolean {
    const controls = this.form().controls;
    const start = controls['Start Date']?.value;
    const end = controls['End Date']?.value;
    return !!start && !!end && end <= start;
  }
  closeForm(): void { this.dialog?.nativeElement.close(); }
  validateForm(): void { this.form().markAllAsTouched(); }
  openRelationships(): void { this.relationshipDialog?.nativeElement.showModal(); }
  closeRelationships(): void { this.relationshipDialog?.nativeElement.close(); }
  openCurriculum(): void { this.curriculumDialog?.nativeElement.showModal(); }
  closeCurriculum(): void { this.curriculumDialog?.nativeElement.close(); }
  openActivation(): void { this.activationDialog?.nativeElement.showModal(); }
  closeActivation(): void { this.activationDialog?.nativeElement.close(); }
}
