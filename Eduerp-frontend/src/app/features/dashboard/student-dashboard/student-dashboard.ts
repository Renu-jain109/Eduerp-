import { Component, computed, inject, signal, effect, DestroyRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../../../core/services/auth.service';
import { StudentService } from '../../../core/services/student.service';
import { StudentPortalService, StudentNotice } from '../../../core/services/student-portal.service';
import { AttendanceService, AttendanceSummary } from '../../../core/services/attendance.service';
import { TimetableService, TimetableEntry } from '../../../core/services/timetable.service';
import { ExaminationService } from '../../../core/services/examination.service';
import { Student } from '../../../core/models/student.model';

interface DashboardState {
  loading: boolean;
  error: string | null;
  student: Student | null;
  attendance: AttendanceSummary | null;
  subjects: any[];
  timetableToday: TimetableEntry[];
  upcomingExams: any[];
  recentNotices: StudentNotice[];
  curriculum: { summary: { total_core_credits: number | null; total_elective_credits: number | null; total_subjects: number } | null; semesters: Array<{ id: number; name: string; semester_number: number | null; core_subjects: number; elective_subjects: number; core_credits: number | null; elective_credits: number | null; }> } | null;
  calendar: { academic_year: { name: string; start_date: string; end_date: string } | null; semesters: Array<{ id: number; name: string; semester_number: number | null; start_date: string | null; end_date: string | null }> } | null;
}

@Component({
  selector: 'app-student-dashboard',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './student-dashboard.html',
  styleUrl: './student-dashboard.css'
})
export class StudentDashboard {
  private readonly auth = inject(AuthService);
  private readonly studentService = inject(StudentService);
  private readonly studentPortalService = inject(StudentPortalService);
  private readonly attendanceService = inject(AttendanceService);
  private readonly timetableService = inject(TimetableService);
  private readonly examinationService = inject(ExaminationService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly state = signal<DashboardState>({
    loading: true,
    error: null,
    student: null,
    attendance: null,
    subjects: [],
    timetableToday: [],
    upcomingExams: [],
    recentNotices: [],
    curriculum: null,
    calendar: null
  });

  readonly now = signal(new Date());

  // ---------- Derived metrics (never fabricated; null = not available) ----------
  readonly attendancePercentage = computed(() => {
    const att = this.state().attendance;
    return att?.percentage ?? null;
  });

  readonly attendanceStatus = computed(() => {
    const pct = this.attendancePercentage();
    if (pct === null) return 'unknown';
    if (pct >= 75) return 'good';
    if (pct >= 65) return 'fair';
    return 'poor';
  });

  readonly creditsTotal = computed(() => {
    const student = this.state().student;
    if (!student) return null;
    const sem = this.state().curriculum?.semesters?.find(s => s.id === student.semester_id);
    const core = sem?.core_credits ?? null;
    const elective = sem?.elective_credits ?? null;
    if (core === null && elective === null) return null;
    return (core ?? 0) + (elective ?? 0);
  });

  readonly creditsEarned = computed(() => {
    const total = this.creditsTotal();
    const subjects = this.state().subjects;
    if (total === null) return null;
    const enrolled = subjects.reduce((sum, s) => sum + (s.credits || 0), 0);
    return Math.min(enrolled, total);
  });

  readonly progressPercentage = computed(() => {
    const total = this.creditsTotal();
    const earned = this.creditsEarned();
    if (total === null || earned === null || total <= 0) return null;
    return Math.round((earned / total) * 100);
  });

  readonly currentSemesterInfo = computed(() => {
    const student = this.state().student;
    if (!student) return null;
    const sem = this.state().curriculum?.semesters?.find(s => s.id === student.semester_id);
    const cal = this.state().calendar?.semesters?.find(s => s.id === student.semester_id);
    return {
      number: sem?.semester_number ?? null,
      startDate: cal?.start_date ?? null,
      endDate: cal?.end_date ?? null
    };
  });

  readonly subjectsWithStatus = computed(() => {
    return this.state().subjects.map(subject => ({
      ...subject,
      progress: subject.faculty_name ? 'ongoing' : 'pending'
    }));
  });

  // Profile failed but the rest of the UI should still render with empty states.
  readonly hasProfile = computed(() => this.state().student !== null);

  constructor() {
    effect(() => {
      this.loadDashboardData();
    }, { allowSignalWrites: true });
  }

  private loadDashboardData(): void {
    const state = this.state();
    if (state.loading) {
      this.fetchAllData();
    }
  }

  private fetchAllData(): void {
    // Fetch student profile
    this.studentService.getMyProfile()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.state.update(s => ({ ...s, student: res.data }));
          this.fetchAttendance(res.data);
          this.fetchSubjects(res.data);
          this.fetchCurriculum(res.data);
          this.fetchTodaysTimetable(res.data);
          this.fetchUpcomingExams(res.data);
        },
        error: (err) => {
          // Profile missing/404 is a data condition, not a page failure —
          // keep rendering the full UI with empty states and a friendly banner.
          console.error('Failed to load student profile:', err);
          const status = err?.status;
          const message = status === 0
            ? 'Cannot reach the server right now. Some details may be unavailable.'
            : 'Your enrollment profile is not available yet. Once the admin office activates and enrolls you, your academic details will appear here.';
          this.state.update(s => ({
            ...s,
            loading: false,
            error: message
          }));
        }
      });

    // Independent calls that don't need the profile
    this.studentPortalService.getMyNotices(1, 4)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.state.update(s => ({ ...s, recentNotices: res.data }));
        },
        error: (err) => console.error('Failed to load notices:', err)
      });

    this.studentPortalService.getAcademicCalendar()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => this.state.update(s => ({ ...s, calendar: res.data })),
        error: (err) => console.error('Failed to load academic calendar:', err)
      });
  }

  private fetchAttendance(student: Student): void {
    const params: Record<string, string> = {
      semester_id: String(student.semester_id)
    };
    if (student.section_id) {
      params['section_id'] = String(student.section_id);
    }

    this.attendanceService.summary(params)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.state.update(s => ({ ...s, attendance: res.data }));
        },
        error: (err) => console.error('Failed to load attendance:', err)
      });
  }

  private fetchSubjects(student: Student): void {
    this.studentPortalService.getMySubjects()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.state.update(s => ({ ...s, subjects: res.data.subjects }));
        },
        error: (err) => console.error('Failed to load subjects:', err)
      });
  }

  private fetchCurriculum(student: Student): void {
    this.studentPortalService.getMyCurriculum()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.state.update(s => ({ ...s, curriculum: res.data }));
        },
        error: (err) => console.error('Failed to load curriculum:', err)
      });
  }

  private fetchTodaysTimetable(student: Student): void {
    const today = new Date().toISOString().split('T')[0];
    this.timetableService.list({
      section_id: String(student.section_id || ''),
      semester_id: String(student.semester_id),
      week_start: today,
      week_end: today
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.state.update(s => ({ ...s, timetableToday: res.data }));
        },
        error: (err) => console.error('Failed to load timetable:', err)
      });
  }

  private fetchUpcomingExams(student: Student): void {
    this.examinationService.list({
      course_id: String(student.course_id),
      semester_id: String(student.semester_id),
      status: 'upcoming',
      limit: '5'
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.state.update(s => ({ ...s, upcomingExams: res.data }));
        },
        error: (err) => console.error('Failed to load exams:', err)
      });
  }

  retry(): void {
    this.state.set({
      loading: true,
      error: null,
      student: null,
      attendance: null,
      subjects: [],
      timetableToday: [],
      upcomingExams: [],
      recentNotices: [],
      curriculum: null,
      calendar: null
    });
  }

  getDayOfWeek(date: Date): string {
    return date.toLocaleDateString('en-US', { weekday: 'short' });
  }

  getFormattedDate(date: Date): string {
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  }

  getSlotStatus(slot: TimetableEntry & { start_time?: string }): string {
    const today = new Date();
    const [h, m] = (slot.start_time || '00:00').split(':').map(Number);
    const [eh, em] = (slot.end_time || '23:59').split(':').map(Number);
    const nowMin = today.getHours() * 60 + today.getMinutes();
    const start = h * 60 + m, end = eh * 60 + em;
    if (nowMin < start) return 'upcoming';
    if (nowMin > end) return 'completed';
    return 'ongoing';
  }

  navigateTo(path: string): void {
    void this.router.navigate([path]);
  }
}
