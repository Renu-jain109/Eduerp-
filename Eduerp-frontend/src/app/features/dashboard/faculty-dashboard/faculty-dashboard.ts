
import { CommonModule } from '@angular/common';
import {
  Component,
  DestroyRef,
  inject,
  signal,
  computed,
  OnInit
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { of } from 'rxjs';
import { catchError } from 'rxjs/operators';

import { AuthService } from '../../../core/services/auth.service';
import { DashboardService } from '../../../core/services/dashboard.service';
import { TimetableService } from '../../../core/services/timetable.service';
import {
  SubjectAllocationService,
  Allocation
} from '../../../core/services/subject-allocation.service';
import { FacultyService } from '../../../core/services/faculty.service';
import { Faculty } from '../../../core/models/faculty.model';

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

export interface EvalItem {
  studentName: string;
  rollNo: string;
  assignment: string;
  subjectCode: string;
  score: string;
  status: 'pending' | 'submitted' | 'published';
}

export interface AtRiskStudent {
  name: string;
  rollNo: string;
  attendancePct: number;
  subjectName: string;
  batchSection: string;
  statusLabel: string;
}

export interface ExamDuty {
  examName: string;
  date: string;
  time: string;
  venue: string;
  role: string;
  subjectCode: string;
}

@Component({
  selector: 'app-faculty-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './faculty-dashboard.html',
  styleUrl: './faculty-dashboard.css',
})
export class FacultyDashboard implements OnInit {

  /* =========================
     SERVICES
  ========================= */

  private readonly auth = inject(AuthService);
  private readonly dashboard = inject(DashboardService);
  private readonly timetable = inject(TimetableService);
  private readonly allocationSvc = inject(SubjectAllocationService);
  private readonly facultySvc = inject(FacultyService);
  private readonly destroyRef = inject(DestroyRef);

  private allocationRequestId = 0;
  private timetableRequestId = 0;

  /* =========================
     FACULTY PROFILE
  ========================= */

  readonly authUser = this.auth.user;

  readonly facultyProfile = signal<Faculty | null>(null);

  readonly profileLoading = signal(true);

  get facultyName(): string {
    return this.auth.user()?.name || 'Faculty';
  }

  /* =========================
     ACADEMIC YEAR
  ========================= */

  academicYears: { id: number; label: string }[] = [];

  readonly selectedYearId = signal('');
  readonly yearsLoading = signal(true);
  readonly currentYearLabel = signal('—');

  /* =========================
     TIMETABLE
  ========================= */

  readonly todayEntries = signal<ClassCard[]>([]);

  readonly timetableLoading = signal(true);
  readonly timetableAvailable = signal(false);

  readonly selectedDateTab = signal(0);
  readonly dateTabs = this.buildDateTabs();

  /* =========================
     ALLOCATIONS AND KPI
  ========================= */

  readonly allocations = signal<Allocation[]>([]);

  readonly allocationsLoading = signal(true);
  readonly allocationsAvailable = signal(false);

  readonly totalStudents = signal<number | null>(null);
  readonly avgAttendancePct = signal<number | null>(null);

  /* =========================
     COMPUTED VALUES
  ========================= */

  readonly assignedCount = computed(
    () => this.allocations().length
  );

  readonly uniqueSubjectCodes = computed(() => {
    return [
      ...new Set(
        this.allocations()
          .map(item => item.subject_code)
          .filter(Boolean)
      )
    ];
  });

  /* =========================
     CURRENT DATE
  ========================= */

  readonly currentDateLabel = new Intl.DateTimeFormat(
    'en-IN',
    {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    }
  ).format(new Date());

  /* =========================
     INITIALIZATION
  ========================= */

  ngOnInit(): void {
    this.loadFacultyProfile();
  }

  /* =========================
     FACULTY PROFILE API
  ========================= */

  private loadFacultyProfile(): void {
    this.profileLoading.set(true);

    const userId = this.auth.user()?.id;

    if (!userId) {
      this.profileLoading.set(false);
      this.allocationsLoading.set(false);
      this.timetableLoading.set(false);
      this.yearsLoading.set(false);
      return;
    }

    this.facultySvc.list({
      identity_id: userId
    }).pipe(
      takeUntilDestroyed(this.destroyRef),
      catchError(() => of(null))
    ).subscribe(res => {

      this.profileLoading.set(false);

      const profile = res?.data?.[0];

      if (profile) {
        this.facultyProfile.set(profile);
      }

      this.loadYears();
    });
  }

  /* =========================
     ACADEMIC YEARS API
  ========================= */

  loadYears(): void {
    this.yearsLoading.set(true);

    this.dashboard.getAcademicYears().pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({

      next: years => {

        this.academicYears = years.map(year => ({
          id: year.id,
          label: year.name
        }));

        const currentYear = years.find(
          year =>
            year.is_current === true ||
            Number(year.is_current) === 1
        ) ?? years[0];

        this.selectedYearId.set(
          currentYear ? String(currentYear.id) : ''
        );

        this.currentYearLabel.set(
          currentYear?.name ?? '—'
        );

        this.yearsLoading.set(false);

        this.loadDashboardData();
      },

      error: () => {
        this.academicYears = [];
        this.selectedYearId.set('');
        this.currentYearLabel.set('—');
        this.yearsLoading.set(false);
        this.loadDashboardData();
      }
    });
  }

  /* =========================
     ACADEMIC YEAR CHANGE
  ========================= */

  onYearChange(id: string | number): void {

    const yearId = String(id);

    this.selectedYearId.set(yearId);

    const year = this.academicYears.find(
      item => String(item.id) === yearId
    );

    this.currentYearLabel.set(year?.label ?? '—');

    this.selectedDateTab.set(0);

    this.loadDashboardData();
  }

  /* =========================
     DASHBOARD DATA
  ========================= */

  private loadDashboardData(): void {

    this.allocations.set([]);
    this.todayEntries.set([]);

    this.totalStudents.set(null);
    this.avgAttendancePct.set(null);

    this.allocationsAvailable.set(false);
    this.timetableAvailable.set(false);

    this.loadAllocations();
  }

  /* =========================
     TEACHING ALLOCATIONS API
  ========================= */

  private loadAllocations(): void {

    const requestId = ++this.allocationRequestId;

    // Invalidate any timetable request for the previous year.
    ++this.timetableRequestId;

    this.allocationsLoading.set(true);
    this.allocationsAvailable.set(false);
    this.allocations.set([]);

    this.timetableLoading.set(true);
    this.timetableAvailable.set(false);
    this.todayEntries.set([]);

    const facultyId = this.facultyProfile()?.id;

    if (!facultyId || !this.selectedYearId()) {
      this.allocationsLoading.set(false);
      this.timetableLoading.set(false);
      return;
    }

    const query: Record<string, string | number> = {
      status: 'active',
      faculty_id: facultyId,
      academic_year_id: this.selectedYearId()
    };

    this.allocationSvc.list(query).pipe(
      takeUntilDestroyed(this.destroyRef),
      catchError(() => of(null))
    ).subscribe(res => {

      if (requestId !== this.allocationRequestId) {
        return;
      }

      this.allocationsLoading.set(false);

      if (!res?.data) {
        this.timetableLoading.set(false);
        return;
      }

      const facultyAllocations = res.data.filter(
        item => String(item.faculty_id) === String(facultyId)
      );

      this.allocations.set(facultyAllocations);

      this.allocationsAvailable.set(true);

      this.loadTodayTimetable();
    });
  }

  /* =========================
     SELECT SCHEDULE DAY
  ========================= */

  selectScheduleDay(index: number): void {

    if (index < 0 || index >= this.dateTabs.length) {
      return;
    }

    this.selectedDateTab.set(index);

    if (!this.allocationsLoading()) {
      this.loadTodayTimetable();
    }
  }

  /* =========================
     TIMETABLE API
  ========================= */

  private loadTodayTimetable(): void {

    const requestId = ++this.timetableRequestId;

    this.timetableLoading.set(true);
    this.timetableAvailable.set(false);
    this.todayEntries.set([]);

    if (
      !this.facultyProfile()?.id ||
      !this.allocationsAvailable() ||
      !this.selectedYearId()
    ) {
      this.timetableLoading.set(false);
      return;
    }

    const allowedAllocationIds = new Set(
      this.allocations().map(item => String(item.id))
    );

    if (!allowedAllocationIds.size) {
      this.timetableLoading.set(false);
      this.timetableAvailable.set(true);
      return;
    }

    const selectedDate =
      this.dateTabs[this.selectedDateTab()]?.date ??
      new Date();

    const weekday = selectedDate.getDay();

    const query: Record<string, string> = {
      weekday: String(weekday),
      academic_year_id: this.selectedYearId()
    };

    this.timetable.list(query).pipe(
      takeUntilDestroyed(this.destroyRef),
      catchError(() => of(null))
    ).subscribe(res => {

      if (requestId !== this.timetableRequestId) {
        return;
      }

      this.timetableLoading.set(false);

      if (!res?.data) {
        return;
      }

      const now = new Date();

      const currentMinutes =
        now.getHours() * 60 + now.getMinutes();

      const isToday =
        selectedDate.toDateString() === now.toDateString();

      const cards: ClassCard[] = res.data

        .filter(entry =>
          allowedAllocationIds.has(
            String(entry.allocation_id)
          )
        )

        .sort((a, b) =>
          this.timeToMins(a.start_time) -
          this.timeToMins(b.start_time)
        )

        .map(entry => {

          const startMinutes =
            this.timeToMins(entry.start_time);

          const endMinutes =
            this.timeToMins(entry.end_time);

          let status: ClassCard['status'] = 'upcoming';

          if (isToday) {

            if (currentMinutes >= endMinutes) {
              status = 'completed';
            } else if (currentMinutes >= startMinutes) {
              status = 'live';
            }

          }

          return {
            id: entry.id,
            subjectCode: entry.subject_code,
            subjectName: entry.subject_name,
            courseName: entry.course_name,
            semesterName: entry.semester_name,
            sectionName: entry.section_name,
            batchName: entry.batch_name ?? null,
            startTime: this.formatTime(entry.start_time),
            endTime: this.formatTime(entry.end_time),
            room: entry.room ?? '',
            sessionType: entry.session_type,
            allocationId: entry.allocation_id,
            status
          };
        });

      this.todayEntries.set(cards);

      this.timetableAvailable.set(true);
    });
  }

  /* =========================
     DATE TABS
  ========================= */

  private buildDateTabs(): {
    label: string;
    short: string;
    date: Date;
  }[] {

    const tabs: {
      label: string;
      short: string;
      date: Date;
    }[] = [];

    const formatter = new Intl.DateTimeFormat(
      'en-IN',
      {
        weekday: 'short',
        day: '2-digit',
        month: 'short'
      }
    );

    for (let index = 0; index < 4; index++) {

      const date = new Date();

      date.setDate(date.getDate() + index);

      tabs.push({
        label: formatter.format(date),
        short: index === 0
          ? 'Today'
          : formatter.format(date),
        date
      });
    }

    return tabs;
  }

  /* =========================
     TIME HELPERS
  ========================= */

  private timeToMins(time: string): number {

    if (!time) {
      return 0;
    }

    const [hours, minutes] =
      time.split(':').map(Number);

    return (hours || 0) * 60 + (minutes || 0);
  }

  private formatTime(time: string): string {

    if (!time) {
      return '—';
    }

    const [hours, minutes] =
      time.split(':').map(Number);

    const period = hours >= 12 ? 'PM' : 'AM';

    const formattedHours = hours % 12 || 12;

    const formattedMinutes = String(
      minutes || 0
    ).padStart(2, '0');

    return `${formattedHours}:${formattedMinutes} ${period}`;
  }
}
