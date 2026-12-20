import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin } from 'rxjs';
import {
  MyResultsResponse,
  ResultSemesterItem,
  StudentPortalService
} from '../../../core/services/student-portal.service';
import {
  ResultsService,
  SemesterResult,
  Transcript
} from '../../../core/services/results.service';

type ActiveTab = 'semester' | 'progress' | 'trend' | 'transcript';
type ResultsData = MyResultsResponse['data'];

interface ResultsState {
  loading: boolean;
  error: string | null;
  data: ResultsData | null;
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
  private readonly resultsService = inject(ResultsService);
  private readonly destroyRef = inject(DestroyRef);

  readonly state = signal<ResultsState>({ loading: true, error: null, data: null });
  readonly activeTab = signal<ActiveTab>('semester');
  readonly selectedSemesterId = signal<number | null>(null);

  readonly studentInfo = computed(() => this.state().data?.student ?? null);
  readonly summary = computed(() => this.state().data?.summary ?? null);
  readonly semestersList = computed(() => this.state().data?.semesters ?? []);
  readonly sgpaTrend = computed(() => this.state().data?.sgpa_trend ?? []);
  readonly notices = computed(() => this.state().data?.notices ?? []);

  // The API returns published grades, not a downloadable official PDF transcript.
  // Keep the PDF/print controls disabled until a genuine transcript export exists.
  readonly transcriptAvailable = computed(() => false);

  readonly creditsProgressPercent = computed(() => {
    const summary = this.summary();
    if (!summary || summary.earned_credits === null || !summary.total_required_credits) return null;
    return Math.min(100, Math.round((summary.earned_credits / summary.total_required_credits) * 100));
  });

  readonly selectedSemester = computed<ResultSemesterItem | null>(() => {
    const list = this.semestersList();
    if (!list.length) return null;

    const selectedId = this.selectedSemesterId();
    if (selectedId !== null) {
      const selected = list.find(semester => semester.id === selectedId);
      if (selected) return selected;
    }

    return [...list].reverse().find(semester => semester.published) ?? list[0];
  });

  readonly bannerSrc = signal('images/student-images/result-and-grades-hero-banner.png');
  readonly publishedList = computed(() => this.semestersList().filter(s => s.published));
  readonly latest = computed(() => {
    const list = this.publishedList();
    return [...list].sort((a, b) => (Date.parse(b.published_date ?? '') || 0) - (Date.parse(a.published_date ?? '') || 0) || b.semester_number - a.semester_number)[0] ?? null;
  });

  /** SGPA line chart geometry (viewBox 560x220), from published semesters only. */
  readonly chart = computed(() => {
    const pts = this.sgpaTrend();
    if (!pts.length) return null;
    const vals = pts.map(p => Number(p.sgpa));
    const yMax = Math.max(10, Math.ceil(Math.max(...vals)));
    const yMin = Math.max(0, Math.floor(Math.min(...vals)) - 2);
    const L = 48, R = 520, T = 16, B = 180;
    const x = (i: number) => pts.length === 1 ? (L + R) / 2 : L + (i * (R - L)) / (pts.length - 1);
    const y = (v: number) => B - ((v - yMin) / (yMax - yMin || 1)) * (B - T);
    const points = pts.map((p, i) => ({ x: x(i), y: y(Number(p.sgpa)), label: p.semester_label, value: Number(p.sgpa) }));
    const ticks = Array.from({ length: 5 }, (_, i) => { const v = yMin + ((yMax - yMin) * i) / 4; return { v, y: y(v) }; });
    const line = points.map(p => `${p.x},${p.y}`).join(' ');
    return { points, ticks, line, area: `${points[0].x},${B} ${line} ${points[points.length - 1].x},${B}`, base: B };
  });

  scorePct(s: { obtained_marks: number | null; max_marks: number | null }): string {
    return s.obtained_marks === null || !s.max_marks ? '—' : `${Math.round((Number(s.obtained_marks) / Number(s.max_marks)) * 100)}`;
  }
  bannerFailed(): void { const fb = 'images/student-images/results-grades-hero-art.svg'; if (this.bannerSrc() !== fb) this.bannerSrc.set(fb); }
  pick(id: number): void { this.selectedSemesterId.set(id); }

  ngOnInit(): void {
    this.loadResults();
  }

  loadResults(): void {
    this.state.set({ loading: true, error: null, data: null });

    // The student portal supplies enrollment/program metadata; ResultsService supplies
    // actual published marks and grades. Do not use the portal's pending placeholders
    // as the source of truth for published grades.
    forkJoin({
      overview: this.portalService.getMyResults(),
      transcript: this.resultsService.getMyTranscript()
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ overview, transcript }) => {
          const data = this.combineResults(overview.data, transcript.data);
          this.state.set({ loading: false, error: null, data });

          const published = [...data.semesters].filter(sem => sem.published).sort((a, b) =>
            (Date.parse(b.published_date ?? '') || 0) - (Date.parse(a.published_date ?? '') || 0) ||
            b.semester_number - a.semester_number || b.id - a.id
          )[0];
          const currentId = data.student?.current_semester_id;
          // Pending semester IDs are negative to avoid collisions with semester-result IDs.
          const currentPending = currentId === null ? null : data.semesters.find(
            sem => sem.id === -currentId
          );
          this.selectedSemesterId.set(published?.id ?? currentPending?.id ?? data.semesters[0]?.id ?? null);
        },
        error: err => {
          console.error('Unable to load Results & Grades:', err);
          const message = err?.status === 403 || err?.status === 404
            ? 'Your student enrollment or results record could not be found.'
            : 'Unable to load Results & Grades right now. Please try again.';
          this.state.set({ loading: false, error: message, data: null });
        }
      });
  }

  private combineResults(overview: ResultsData, transcript: Transcript): ResultsData {
    // Student-facing results must contain only grades explicitly published/locked.
    const released = transcript.semesters.filter(
      semester => semester.status === 'published' || semester.status === 'locked'
    );
    const releasedSemesterIds = new Set(released.map(semester => semester.semester_id));
    const semesterNumberById = new Map(overview.semesters.map(
      semester => [semester.id, semester.semester_number] as const
    ));

    const publishedSemesters: ResultSemesterItem[] = released.map(semester => ({
      // Semester-result ID, not semester ID: supports separate attempts/academic years.
      id: semester.id,
      semester_name: semester.semester_name,
      semester_number: semesterNumberById.get(semester.semester_id) ?? 0,
      published: true,
      published_date: semester.published_at,
      sgpa: semester.sgpa,
      credits_earned: semester.total_credits_earned,
      credits_total: semester.total_credits_registered,
      result_status: semester.status === 'locked' ? 'Locked' : 'Published',
      subjects: semester.subjects.map(subject => ({
        subject_code: subject.subject_code,
        subject_name: subject.subject_name,
        credits: subject.credits ?? 0,
        obtained_marks: subject.total_marks,
        max_marks: subject.max_total_marks,
        letter_grade: subject.grade_letter,
        grade_points: subject.grade_points,
        result_status: this.subjectResultLabel(subject.result_status)
      }))
    }));

    // Preserve upcoming/unpublished semesters from the enrollment roadmap.
    // Never overwrite published results with placeholder grades from /my-results.
    const pendingSemesters: ResultSemesterItem[] = overview.semesters
      .filter(semester => !releasedSemesterIds.has(semester.id))
      .map(semester => ({
        ...semester,
        id: -semester.id,
        published: false,
        published_date: null,
        sgpa: null,
        credits_earned: null,
        credits_total: null,
        result_status: 'Pending',
        subjects: []
      }));

    const semesters = [...publishedSemesters, ...pendingSemesters]
      .sort((a, b) => a.semester_number - b.semester_number || a.id - b.id);

    const newestFirst = [...released].sort((a, b) =>
      b.academic_year_id - a.academic_year_id ||
      (Date.parse(b.published_at ?? '') || 0) - (Date.parse(a.published_at ?? '') || 0) ||
      b.id - a.id
    );
    const newestWithGpa = newestFirst.find(semester => semester.sgpa !== null);
    const creditsEarned = transcript.cgpa?.total_credits_earned ?? (
      released.length ? released.reduce((sum, semester) => sum + semester.total_credits_earned, 0) : null
    );

    return {
      ...overview,
      summary: {
        ...overview.summary,
        cgpa: transcript.cgpa?.cgpa ?? null,
        latest_sgpa: newestWithGpa?.sgpa ?? null,
        earned_credits: creditsEarned,
        completed_semesters: released.length ? new Set(released.map(semester => semester.semester_id)).size : null,
        academic_standing: null
      },
      semesters,
      sgpa_trend: [...released]
        .filter((semester): semester is SemesterResult & { sgpa: number } => semester.sgpa !== null)
        .sort((a, b) => a.academic_year_id - b.academic_year_id ||
          (semesterNumberById.get(a.semester_id) ?? 0) - (semesterNumberById.get(b.semester_id) ?? 0))
        .map(semester => ({ semester_label: semester.semester_name, sgpa: semester.sgpa })),
      // A published results API response alone does not establish a downloadable PDF.
      transcript_available: false,
      notices: overview.notices ?? []
    };
  }

  private subjectResultLabel(status: string): string {
    const labels: Record<string, string> = {
      pass: 'Pass', fail: 'Fail', absent: 'Absent',
      incomplete: 'Incomplete', supplementary: 'Supplementary'
    };
    return labels[status] ?? status;
  }

  setTab(tab: ActiveTab): void {
    this.activeTab.set(tab);
  }

  onSemesterChange(event: Event): void {
    const value = Number((event.target as HTMLSelectElement).value);
    if (!Number.isNaN(value)) this.selectedSemesterId.set(value);
  }

  printTranscript(): void {
    if (!this.transcriptAvailable()) return;
    window.print();
  }
}
