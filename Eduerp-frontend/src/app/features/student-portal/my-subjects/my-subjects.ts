import { Component, OnInit, inject, signal, DestroyRef, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { StudentPortalService, StudentSubject } from '../../../core/services/student-portal.service';
import { StudentService } from '../../../core/services/student.service';

type SubjectsTab = 'list' | 'syllabus' | 'progress';
type ViewMode = 'card' | 'list';

interface SubjectsState {
  loading: boolean;
  error: string | null;
  subjects: StudentSubject[];
  academicYearName: string | null;
  semesterName: string | null;
}

@Component({
  selector: 'app-my-subjects',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './my-subjects.html',
  styleUrl: './my-subjects.css'
})
export class MySubjects implements OnInit {
  private readonly portalService = inject(StudentPortalService);
  private readonly studentService = inject(StudentService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly state = signal<SubjectsState>({
    loading: true,
    error: null,
    subjects: [],
    academicYearName: null,
    semesterName: null
  });

  readonly activeTab = signal<SubjectsTab>('list');
  readonly viewMode = signal<ViewMode>('card');
  readonly searchQuery = signal('');
  readonly filterType = signal<'all' | 'theory' | 'practical' | 'theory_practical'>('all');
  readonly selectedSubject = signal<StudentSubject | null>(null);

  readonly filteredSubjects = computed(() => {
    let subjects = this.state().subjects;
    const query = this.searchQuery().trim().toLowerCase();
    const type = this.filterType();

    if (query) {
      subjects = subjects.filter(s =>
        s.name.toLowerCase().includes(query) ||
        s.code.toLowerCase().includes(query) ||
        (s.faculty_name && s.faculty_name.toLowerCase().includes(query))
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

  ngOnInit(): void {
    this.loadSubjects();
  }

  loadSubjects(): void {
    this.state.update(s => ({ ...s, loading: true, error: null }));

    this.studentService.getMyProfile()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (profileRes) => {
          this.state.update(s => ({
            ...s,
            academicYearName: profileRes.data?.academic_year_name ?? null,
            semesterName: profileRes.data?.semester_name ?? null
          }));
        },
        error: () => {
          // Profile labels are optional; subjects still load
        }
      });

    this.portalService.getMySubjects()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.state.update(s => ({
            ...s,
            loading: false,
            error: null,
            subjects: res.data?.subjects ?? []
          }));
        },
        error: (err) => {
          console.error('Failed to load subjects:', err);
          const msg = err?.status === 404
            ? 'No active enrollment found for your account.'
            : 'Unable to load your enrolled subjects. Please try again.';
          this.state.update(s => ({
            ...s,
            loading: false,
            error: msg
          }));
        }
      });
  }

  setTab(tab: SubjectsTab): void {
    this.activeTab.set(tab);
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode.set(mode);
  }

  onSearch(event: Event): void {
    this.searchQuery.set((event.target as HTMLInputElement).value);
  }

  onTypeChange(event: Event): void {
    this.filterType.set((event.target as HTMLSelectElement).value as any);
  }

  openDetails(subject: StudentSubject): void {
    this.selectedSubject.set(subject);
  }

  closeDetails(): void {
    this.selectedSubject.set(null);
  }

  navigateTo(path: string): void {
    this.router.navigate([path]);
  }
}
