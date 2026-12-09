import { Component, OnInit, inject, signal, computed, DestroyRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  StudentPortalService,
  MyResultsResponse,
  ResultSemesterItem
} from '../../../core/services/student-portal.service';

type ActiveTab = 'semester' | 'progress' | 'trend' | 'transcript';

interface ResultsState {
  loading: boolean;
  error: string | null;
  data: MyResultsResponse['data'] | null;
}

@Component({
  selector: 'app-results-grades',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './results-grades.html',
  styleUrl: './results-grades.css'
})
export class ResultsGrades implements OnInit {
  private readonly portalService = inject(StudentPortalService);
  private readonly destroyRef = inject(DestroyRef);

  readonly state = signal<ResultsState>({
    loading: true,
    error: null,
    data: null
  });

  readonly activeTab = signal<ActiveTab>('semester');
  readonly selectedSemesterId = signal<number | null>(null);

  readonly studentInfo = computed(() => this.state().data?.student ?? null);
  readonly summary = computed(() => this.state().data?.summary ?? null);
  readonly semestersList = computed(() => this.state().data?.semesters ?? []);
  readonly sgpaTrend = computed(() => this.state().data?.sgpa_trend ?? []);
  readonly notices = computed(() => this.state().data?.notices ?? []);
  readonly transcriptAvailable = computed(() => this.state().data?.transcript_available ?? false);

  readonly creditsProgressPercent = computed(() => {
    const s = this.summary();
    if (!s || s.earned_credits === null || !s.total_required_credits) return null;
    return Math.min(100, Math.round((s.earned_credits / s.total_required_credits) * 100));
  });

  readonly selectedSemester = computed<ResultSemesterItem | null>(() => {
    const list = this.semestersList();
    if (!list.length) return null;
    const id = this.selectedSemesterId();
    if (id !== null) {
      const found = list.find(s => s.id === id);
      if (found) return found;
    }
    const published = [...list].reverse().find(s => s.published);
    return published ?? list[0];
  });

  ngOnInit(): void {
    this.loadResults();
  }

  loadResults(): void {
    this.state.set({ loading: true, error: null, data: null });
    this.portalService.getMyResults()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.state.set({ loading: false, error: null, data: res.data });
          const list = res.data?.semesters ?? [];
          const latestPublished = [...list].reverse().find(s => s.published);
          const currentId = res.data?.student?.current_semester_id ?? null;
          if (latestPublished) {
            this.selectedSemesterId.set(latestPublished.id);
          } else if (currentId !== null) {
            this.selectedSemesterId.set(currentId);
          } else if (list.length) {
            this.selectedSemesterId.set(list[0].id);
          }
        },
        error: (err) => {
          console.error('Failed to load results:', err);
          const msg = err?.status === 404
            ? 'No active student enrollment was found for your account.'
            : 'Unable to load Results & Grades right now. Please try again.';
          this.state.set({ loading: false, error: msg, data: null });
        }
      });
  }

  setTab(tab: ActiveTab): void {
    this.activeTab.set(tab);
  }

  onSemesterChange(event: Event): void {
    const value = Number((event.target as HTMLSelectElement).value);
    if (!Number.isNaN(value)) {
      this.selectedSemesterId.set(value);
    }
  }

  printTranscript(): void {
    if (!this.transcriptAvailable()) return;
    window.print();
  }
}
