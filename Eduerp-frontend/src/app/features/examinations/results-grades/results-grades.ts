import { Component, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';

@Component({ selector: 'app-results-grades', imports: [CommonModule, ReactiveFormsModule], templateUrl: './results-grades.html', styleUrl: './results-grades.css' })
export class ResultsGrades {
  @ViewChild('editDialog') editDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('gradeScaleDialog') gradeScaleDialog?: ElementRef<HTMLDialogElement>;
  private readonly fb = inject(FormBuilder);
  readonly view = signal<'list' | 'grid' | 'matrix'>('list');
  readonly scale = [
    { grade: 'O', range: '90% – 100%', point: '10.0', classification: 'Outstanding' },
    { grade: 'A+', range: '80% – 89.9%', point: '9.0', classification: 'Excellent' },
    { grade: 'A', range: '70% – 79.9%', point: '8.0', classification: 'Very Good' },
    { grade: 'B+', range: '60% – 69.9%', point: '7.0', classification: 'Good' },
    { grade: 'B', range: '55% – 59.9%', point: '6.0', classification: 'Above Average' },
    { grade: 'C', range: '45% – 54.9%', point: '5.0', classification: 'Average' },
    { grade: 'F', range: 'Below 45%', point: '0.0', classification: 'Re-Appear / Fail' }
  ];
  readonly editForm = this.fb.nonNullable.group({
    student: ['', Validators.required], roll: ['', Validators.required], course: '', semester: '', examination: '',
    subject: ['', Validators.required], credits: [null as number | null], marks: [null as number | null, Validators.required],
    maxMarks: [null as number | null], status: 'draft'
  });
  openCreate(): void { this.editForm.reset({ student: '', roll: '', course: '', semester: '', examination: '', subject: '', credits: null, marks: null, maxMarks: null, status: 'draft' }); this.editDialog?.nativeElement.showModal(); }
  openGradeScale(): void { this.gradeScaleDialog?.nativeElement.showModal(); }
}
