import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { StudentPortalService, StudentProgram } from '../../../core/services/student-portal.service';

@Component({
  imports: [DatePipe, DecimalPipe, RouterLink],
  selector: 'app-my-program',
  styleUrl: './my-program.css',
  templateUrl: './my-program.html',
})
export class MyProgram {
  private readonly api = inject(StudentPortalService);
  private readonly destroy = inject(DestroyRef);
  protected readonly curriculumUrl = this.api.curriculumUrl;
  protected readonly data = signal<StudentProgram | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly selectedId = signal<number | null>(null);
  protected readonly term = computed(() => this.data()?.semesters.find(item => item.id === this.selectedId()));
  protected readonly termStats = computed(() => {
    const subjects = this.term()?.subjects ?? [];
    return { credits: subjects.reduce((total, subject) => total + subject.credits, 0),
      practical: subjects.filter(subject => subject.type !== 'theory').length,
      electives: subjects.filter(subject => subject.classification === 'elective').length };
  });
  protected readonly levels = { bachelor: 'Undergraduate', master: 'Postgraduate', phd: 'Doctoral' };

  constructor() { this.loadProgramData(); }

  protected loadProgramData(): void {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set('');
    this.api.getMyProgram().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: response => {
        this.loading.set(false);
        if (!response.success) {
          this.error.set('Your program details could not be loaded.');
          return;
        }
        this.data.set(response.data);
        this.selectedId.set(response.data?.currentSemester?.id ?? response.data?.semesters[0]?.id ?? null);
      },
      error: () => {
        this.loading.set(false);
        this.error.set('Your program details could not be loaded.');
      },
    });
  }
}
