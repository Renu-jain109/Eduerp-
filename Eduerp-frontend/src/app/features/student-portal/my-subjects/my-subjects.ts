import { Component, inject, signal, effect, DestroyRef, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { StudentPortalService, StudentSubject, MySubjectsResponse } from '../../../core/services/student-portal.service';
import { StudentService } from '../../../core/services/student.service';

interface SubjectsState {
  loading: boolean;
  error: string | null;
  subjects: StudentSubject[];
  enrollmentInfo: {
    course_id: number;
    semester_id: number;
    section_id: number | null;
    batch_id: number | null;
  } | null;
}

@Component({
  selector: 'app-my-subjects',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './my-subjects.html',
  styleUrl: './my-subjects.css'
})
export class MySubjects {
  private readonly portalService = inject(StudentPortalService);
  private readonly studentService = inject(StudentService);
  private readonly destroyRef = inject(DestroyRef);

  readonly state = signal<SubjectsState>({
    loading: true,
    error: null,
    subjects: [],
    enrollmentInfo: null
  });

  readonly searchQuery = signal('');
  readonly filterType = signal<'all' | 'theory' | 'practical' | 'theory_practical'>('all');

  readonly filteredSubjects = computed(() => {
    let subjects = this.state().subjects;
    const query = this.searchQuery().toLowerCase();
    const type = this.filterType();

    if (query) {
      subjects = subjects.filter(s =>
        s.name.toLowerCase().includes(query) ||
        s.code.toLowerCase().includes(query)
      );
    }

    if (type !== 'all') {
      subjects = subjects.filter(s => s.subject_type === type);
    }

    return subjects;
  });

  readonly totalCredits = computed(() =>
    this.filteredSubjects().reduce((sum, s) => sum + (s.credits || 0), 0)
  );

  readonly coreSubjects = computed(() =>
    this.filteredSubjects().filter(s => !s.is_elective).length
  );

  readonly electiveSubjects = computed(() =>
    this.filteredSubjects().filter(s => s.is_elective).length
  );

  constructor() {
    effect(() => {
      this.loadSubjects();
    }, { allowSignalWrites: true });
  }

  private loadSubjects(): void {
    const state = this.state();
    if (state.loading) {
      this.portalService.getMySubjects()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (res) => {
            this.state.set({
              loading: false,
              error: null,
              subjects: res.data.subjects,
              enrollmentInfo: {
                course_id: res.data.course_id,
                semester_id: res.data.semester_id,
                section_id: res.data.section_id,
                batch_id: res.data.batch_id
              }
            });
          },
          error: (err) => {
            console.error('Failed to load subjects:', err);
            this.state.set({
              loading: false,
              error: 'Failed to load your subjects. Please try again.',
              subjects: [],
              enrollmentInfo: null
            });
          }
        });
    }
  }

  retry(): void {
    this.state.set({
      loading: true,
      error: null,
      subjects: [],
      enrollmentInfo: null
    });
  }

  getSubjectTypeLabel(type: string): string {
    const labels: Record<string, string> = {
      theory: 'Theory',
      practical: 'Practical',
      theory_practical: 'Theory & Practical'
    };
    return labels[type] || type;
  }

  getSubjectTypeColor(type: string): string {
    const colors: Record<string, string> = {
      theory: '#8b39ef',
      practical: '#0284c7',
      theory_practical: '#7c3aed'
    };
    return colors[type] || '#999';
  }

  getSubjectTypeBackground(type: string): string {
    const colors: Record<string, string> = {
      theory: '#e7d4ff',
      practical: '#dbeafe',
      theory_practical: '#ede9fe'
    };
    return colors[type] || '#f0f0f0';
  }

  getSubjectClassification(subject: StudentSubject): string {
    return subject.is_elective ? 'Elective' : 'Core';
  }

  getSubjectClassificationColor(isElective: boolean): string {
    return isElective ? '#bb8af7' : '#8b39ef';
  }
}