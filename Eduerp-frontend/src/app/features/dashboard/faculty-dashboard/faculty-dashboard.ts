import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../../../core/services/auth.service';
import { TimetableService } from '../../../core/services/timetable.service';
import { FacultyClass, FacultyClassesService } from '../../../core/services/faculty-classes.service';
import { FacultyAssignmentsService, RecentSubmission } from '../../../core/services/faculty-assignments.service';
import { FacultyTeachingService } from '../../../core/services/faculty-teaching.service';
import { AttendanceService } from '../../../core/services/attendance.service';
import { FacultyMentoringService } from '../../../core/services/faculty-mentoring.service';
import { NoticeService } from '../../../core/services/notice.service';
import { Notice } from '../../../core/models/notice.model';

export interface ClassCard {
  id: number;
  subjectCode: string;
  subjectName: string;
  courseName: string;
  semesterName: string;
  sectionName: string;
  batchName: string | null;
  startTime: string;
  endTime: string;
  room: string;
  sessionType: 'theory' | 'practical';
  allocationId: number;
  status: 'completed' | 'live' | 'upcoming';
}

/**
 * Faculty dashboard. Every number comes from faculty-scoped APIs that derive the faculty from the session:
 * GET /api/faculty-classes (years, classes, students, weekly hours), GET /api/faculty-classes/students (attendance average),
 * GET /api/faculty-assignments/summary (awaiting review) and GET /api/timetable (faculty-visible entries).
 * A failed source shows its own error and never falls back to made-up values.
 */
@Component({
  selector: 'app-faculty-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './faculty-dashboard.html',
  styleUrl: './faculty-dashboard.css',
})
export class FacultyDashboard implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly timetable = inject(TimetableService);
  private readonly classesApi = inject(FacultyClassesService);
  private readonly assignmentsApi = inject(FacultyAssignmentsService);
  private readonly teachingApi = inject(FacultyTeachingService);
  private readonly attendanceApi = inject(AttendanceService);
  private readonly mentoringApi = inject(FacultyMentoringService);
  private readonly noticesApi = inject(NoticeService);
  private readonly destroyRef = inject(DestroyRef);

  private classesRequestId = 0;
  private timetableRequestId = 0;
  private extrasRequestId = 0;

  readonly authUser = this.auth.user;
  get facultyName(): string { return this.auth.user()?.name || 'Faculty'; }

  /* Academic year (only years in which this faculty member holds active allocations). */
  academicYears: { id: number; label: string }[] = [];
  readonly selectedYearId = signal('');
  readonly yearsLoading = signal(true);
  readonly currentYearLabel = signal('-');

  /* Classes and KPIs. */
  readonly classes = signal<FacultyClass[]>([]);
  readonly allocationsLoading = signal(true);
  readonly allocationsAvailable = signal(false);
  readonly allocationsError = signal('');
  readonly totalStudents = signal<number | null>(null);
  readonly weeklyHours = signal<number | null>(null);
  readonly avgAttendancePct = signal<number | null>(null);
  readonly attendanceError = signal(false);
  readonly pendingEvaluations = signal<number | null>(null);
  readonly pendingError = signal(false);
  /** Timetable sessions per week across all classes; 0 means no published timetable entries (not missing data). */
  readonly sessionsPerWeek = signal<number | null>(null);

  /* Teaching overview. null = not loaded or unavailable; the matching *Error flag tells which. */
  readonly classesConducted = signal<number | null>(null);
  readonly conductedError = signal(false);
  readonly evaluationsReviewed = signal<number | null>(null);
  readonly evaluationsSubmitted = signal<number | null>(null);
  readonly syllabus = signal<{ covered: number; total: number; pct: number | null } | null>(null);
  readonly syllabusError = signal(false);

  /* Recent submissions. */
  readonly recentSubmissions = signal<RecentSubmission[] | null>(null);
  readonly submissionsError = signal(false);

  /* Mentoring. */
  readonly mentees = signal<number | null>(null);
  readonly pendingMeetings = signal<number | null>(null);
  readonly followUpsDue = signal<number | null>(null);
  readonly mentoringError = signal(false);
  readonly meetingsError = signal(false);

  /* Notices (not tied to an academic year). */
  readonly notices = signal<(Notice & { read_at: string | null })[] | null>(null);
  readonly noticesError = signal(false);

  /* Timetable. */
  readonly todayEntries = signal<ClassCard[]>([]);
  readonly timetableLoading = signal(true);
  readonly timetableAvailable = signal(false);
  readonly timetableError = signal('');
  readonly selectedDateTab = signal(0);
  readonly dateTabs = this.buildDateTabs();

  readonly assignedCount = computed(() => this.classes().length);
  readonly uniqueSubjectCodes = computed(() => [...new Set(this.classes().map(c => c.subject_code).filter(Boolean))]);

  readonly currentDateLabel = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date());

  /** Overall completion = official syllabus topics covered across all classes in the selected year. */
  readonly completionPct = computed(() => this.syllabus()?.pct ?? null);

  ngOnInit(): void { this.loadClasses(); this.loadNotices(); this.loadMentoringSchedule(); }

  private loadNotices(): void {
    this.noticesError.set(false);
    this.noticesApi.feed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: r => this.notices.set((r?.data ?? []).slice(0, 3)),
      error: () => { this.notices.set(null); this.noticesError.set(true); },
    });
  }

  /** Upcoming scheduled mentoring sessions this week (date-based, so not year-filtered). */
  private loadMentoringSchedule(): void {
    const today = this.isoDate(new Date());
    this.mentoringApi.schedule().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: s => this.pendingMeetings.set((s?.days ?? []).filter(d => d.date >= today)
        .reduce((n, d) => n + d.sessions.filter(x => x.status === 'scheduled').length, 0)),
      error: () => { this.pendingMeetings.set(null); this.meetingsError.set(true); },
    });
  }

  private isoDate(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  onYearChange(id: string | number): void {
    this.selectedYearId.set(String(id));
    this.selectedDateTab.set(0);
    this.loadClasses(Number(id));
  }

  retry(): void { this.loadClasses(this.selectedYearId() ? Number(this.selectedYearId()) : undefined); }

  private loadClasses(yearId?: number): void {
    const requestId = ++this.classesRequestId;
    ++this.timetableRequestId;
    this.allocationsLoading.set(true);
    this.yearsLoading.set(true);
    this.allocationsError.set('');
    this.allocationsAvailable.set(false);
    this.timetableLoading.set(true);
    this.timetableAvailable.set(false);
    this.timetableError.set('');
    this.todayEntries.set([]);

    this.classesApi.list(yearId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: data => {
        if (requestId !== this.classesRequestId) return;
        this.academicYears = data.academic_years.map(y => ({ id: y.id, label: y.name }));
        this.selectedYearId.set(data.academic_year_id ? String(data.academic_year_id) : '');
        this.currentYearLabel.set(this.academicYears.find(y => y.id === data.academic_year_id)?.label ?? '-');
        this.classes.set(data.classes);
        this.totalStudents.set(data.summary.students);
        this.weeklyHours.set(Math.round(data.classes.reduce((n, c) => n + c.weekly_hours, 0) * 10) / 10);
        this.sessionsPerWeek.set(data.summary.sessions_week);
        this.yearsLoading.set(false);
        this.allocationsLoading.set(false);
        this.allocationsAvailable.set(true);
        this.loadExtras(data.academic_year_id);
        this.loadTodayTimetable();
      },
      error: () => {
        if (requestId !== this.classesRequestId) return;
        this.classes.set([]);
        this.totalStudents.set(null);
        this.weeklyHours.set(null);
        this.sessionsPerWeek.set(null);
        this.avgAttendancePct.set(null);
        this.pendingEvaluations.set(null);
        this.yearsLoading.set(false);
        this.allocationsLoading.set(false);
        this.timetableLoading.set(false);
        this.allocationsError.set('Could not load your classes. Check your connection and try again.');
      },
    });
  }

  /** Attendance average and awaiting-review count. Each can fail on its own without hiding the rest. */
  private loadExtras(yearId: number | null): void {
    const requestId = ++this.extrasRequestId;
    for (const s of [this.avgAttendancePct, this.pendingEvaluations, this.classesConducted, this.evaluationsReviewed, this.evaluationsSubmitted, this.mentees, this.followUpsDue]) s.set(null);
    this.syllabus.set(null);
    this.recentSubmissions.set(null);
    for (const e of [this.attendanceError, this.pendingError, this.conductedError, this.syllabusError, this.submissionsError]) e.set(false);
    if (!yearId) return;
    const mine = <T>(fn: (v: T) => void) => (v: T) => { if (requestId === this.extrasRequestId) fn(v); };

    this.attendanceApi.summary({ academic_year_id: yearId }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: mine(r => this.classesConducted.set(r?.data?.sessions ?? null)),
      error: mine(() => this.conductedError.set(true)),
    });
    this.teachingApi.planningCoverage({ academic_year_id: yearId }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: mine(rows => {
        const total = (rows ?? []).reduce((n, r) => n + Number(r.official_topics || 0), 0);
        const covered = (rows ?? []).reduce((n, r) => n + Number(r.official_topics_covered || 0), 0);
        this.syllabus.set({ covered, total, pct: total ? Math.round((covered / total) * 1000) / 10 : null });
      }),
      error: mine(() => this.syllabusError.set(true)),
    });
    this.assignmentsApi.recentSubmissions(yearId, 5).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: mine(rows => this.recentSubmissions.set(rows ?? [])),
      error: mine(() => this.submissionsError.set(true)),
    });
    this.mentoringError.set(false);
    this.mentoringApi.overview(yearId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: mine(o => { this.mentees.set(o?.summary?.mentees ?? null); this.followUpsDue.set(o?.summary?.pending_follow_ups ?? null); }),
      error: mine(() => this.mentoringError.set(true)),
    });

    this.classesApi.students({ academic_year_id: yearId, limit: 1 }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: d => { if (requestId === this.extrasRequestId) this.avgAttendancePct.set(d?.summary?.average_attendance ?? null); },
      error: () => { if (requestId === this.extrasRequestId) this.attendanceError.set(true); },
    });
    this.assignmentsApi.summary(yearId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: s => {
        if (requestId !== this.extrasRequestId) return;
        this.pendingEvaluations.set(s?.awaiting_review ?? null);
        this.evaluationsReviewed.set(s?.reviewed ?? null);
        this.evaluationsSubmitted.set(s?.submitted ?? null);
      },
      error: () => { if (requestId === this.extrasRequestId) this.pendingError.set(true); },
    });
  }

  selectScheduleDay(index: number): void {
    if (index < 0 || index >= this.dateTabs.length) return;
    this.selectedDateTab.set(index);
    if (this.allocationsAvailable()) this.loadTodayTimetable();
  }

  private loadTodayTimetable(): void {
    const requestId = ++this.timetableRequestId;
    this.timetableLoading.set(true);
    this.timetableAvailable.set(false);
    this.timetableError.set('');
    this.todayEntries.set([]);

    const allowed = new Set(this.classes().map(c => String(c.allocation_id)));
    if (!allowed.size || !this.selectedYearId()) {
      this.timetableLoading.set(false);
      this.timetableAvailable.set(true);
      return;
    }

    const selectedDate = this.dateTabs[this.selectedDateTab()]?.date ?? new Date();
    this.timetable.list({ weekday: String(selectedDate.getDay()), academic_year_id: this.selectedYearId() })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: res => {
          if (requestId !== this.timetableRequestId) return;
          const now = new Date();
          const nowMinutes = now.getHours() * 60 + now.getMinutes();
          const isToday = selectedDate.toDateString() === now.toDateString();
          const cards: ClassCard[] = res.data
            .filter(e => allowed.has(String(e.allocation_id)))
            .sort((a, b) => this.timeToMins(a.start_time) - this.timeToMins(b.start_time))
            .map(e => {
              const start = this.timeToMins(e.start_time), end = this.timeToMins(e.end_time);
              let status: ClassCard['status'] = 'upcoming';
              if (isToday) status = nowMinutes >= end ? 'completed' : nowMinutes >= start ? 'live' : 'upcoming';
              return {
                id: e.id, subjectCode: e.subject_code, subjectName: e.subject_name, courseName: e.course_name,
                semesterName: e.semester_name, sectionName: e.section_name, batchName: e.batch_name ?? null,
                startTime: this.formatTime(e.start_time), endTime: this.formatTime(e.end_time), room: e.room ?? '',
                sessionType: e.session_type, allocationId: e.allocation_id, status,
              };
            });
          this.todayEntries.set(cards);
          this.timetableAvailable.set(true);
          this.timetableLoading.set(false);
        },
        error: () => {
          if (requestId !== this.timetableRequestId) return;
          this.timetableLoading.set(false);
          this.timetableError.set('Could not load the timetable.');
        },
      });
  }

  private buildDateTabs(): { label: string; short: string; date: Date }[] {
    const formatter = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: '2-digit', month: 'short' });
    return [0, 1, 2, 3].map(index => {
      const date = new Date();
      date.setDate(date.getDate() + index);
      return { label: formatter.format(date), short: index === 0 ? 'Today' : formatter.format(date), date };
    });
  }

  private timeToMins(time: string): number {
    if (!time) return 0;
    const [hours, minutes] = time.split(':').map(Number);
    return (hours || 0) * 60 + (minutes || 0);
  }

  private formatTime(time: string): string {
    if (!time) return '-';
    const [hours, minutes] = time.split(':').map(Number);
    return `${hours % 12 || 12}:${String(minutes || 0).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
  }
}
