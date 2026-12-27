import { DatePipe, DecimalPipe, PercentPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Observable, interval, map, tap } from 'rxjs';
import { API_BASE_URL } from '../../../core/api-config';
import { AcademicYearService } from '../../../core/services/academic-year.service';
import { ExaminationService } from '../../../core/services/examination.service';
import { TimetableEntry, TimetableService } from '../../../core/services/timetable.service';

interface Profile {
  name: string;
  institution: string | null;
  enrollment: string;
  program: string;
  duration_years: number;
  required_credits: number | null;
  semester_id: number;
  semester: string;
  section: string | null;
  academic_year: string;
}

interface Subject {
  semester_id: number;
  semester_name: string;
  subject_id: number;
  subject_code: string;
  subject_name: string;
}

const statuses = [
  { key: 'present', label: 'Present', color: '#6d28d9' },
  { key: 'absent', label: 'Absent', color: '#a66be7' },
  { key: 'late', label: 'Late', color: '#c4a1ea' },
  { key: 'excused', label: 'Excused', color: '#e5d8f5' },
] as const;

type StatusCounts = Record<(typeof statuses)[number]['key'], number>;
interface AttendanceData {
  records: (Subject & StatusCounts)[];
  subjects: Subject[];
}

interface CalendarEvent { title: string; date: string; category: string; deadline?: boolean }
interface Notice { id: number; title: string; priority: string; publish_date: string }
interface AdmitCard { id: number; title: string; code: string; admit_card_number: string }

function section<T>() {
  return signal<{ loading: boolean; error: boolean; data: T | null }>({
    loading: true, error: false, data: null,
  });
}

function attendanceRate(counts: StatusCounts): number | null {
  const total = counts.present + counts.absent + counts.late;
  return total ? (counts.present + counts.late) / total : null;
}

function sumAttendance(records: AttendanceData['records']): StatusCounts {
  const totals: StatusCounts = { present: 0, absent: 0, late: 0, excused: 0 };
  for (const row of records) {
    for (const { key } of statuses) totals[key] += Number(row[key]);
  }
  return totals;
}

const campusTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

@Component({
  imports: [RouterLink, DatePipe, DecimalPipe, PercentPipe],
  selector: 'app-student-dashboard',
  styleUrl: './student-dashboard.css',
  templateUrl: './student-dashboard.html',
})
export class StudentDashboard {
  private readonly http = inject(HttpClient);
  private readonly yearState = inject(AcademicYearService);
  private readonly timetableService = inject(TimetableService);
  private readonly examinationService = inject(ExaminationService);
  private readonly destroy = inject(DestroyRef);
  private readonly clock = signal(new Date());

  protected readonly profile = section<Profile>();
  protected readonly timetable = section<TimetableEntry[]>();
  protected readonly attendance = section<AttendanceData>();
  protected readonly calendar = section<CalendarEvent[]>();
  protected readonly notices = section<Notice[]>();
  protected readonly exams = section<Record<string, string | null>[]>();
  protected readonly admitCards = section<AdmitCard[]>();
  protected readonly statuses = statuses; protected readonly bannerOk = signal(true);
  protected readonly attendanceSemester = signal('');
  protected readonly campus = computed(() => {
    const parts = Object.fromEntries(campusTime.formatToParts(this.clock()).map(part => [part.type, part.value]));
    const date = [parts['year'], parts['month'], parts['day']].join('-');
    return { date, time: [parts['hour'], parts['minute']].join(':'), weekday: new Date(date).getUTCDay() };
  });

  protected readonly classes = computed(() => {
    const { date, weekday, time } = this.campus();
    return (this.timetable().data ?? []).filter(slot => Number(slot.weekday) % 7 === weekday &&
      (!slot.effective_from || slot.effective_from <= date) &&
      (!slot.effective_to || slot.effective_to >= date)).map(slot => ({
        ...slot,
        phase: time < slot.start_time ? 'Upcoming' : time < slot.end_time ? 'Ongoing' : 'Completed',
      }));
  });

  protected readonly semesters = computed(() => {
    const options = new Map<number, string>();
    const profile = this.profile().data;
    if (profile) options.set(profile.semester_id, profile.semester);
    for (const row of this.attendance().data?.records ?? []) {
      options.set(row.semester_id, row.semester_name);
    }
    return [...options];
  });

  protected readonly attendanceCounts = computed(() => {
    const semester = this.attendanceSemester();
    const records = this.attendance().data?.records ?? [];
    return sumAttendance(semester ? records.filter(row => String(row.semester_id) === semester) : records);
  });

  protected readonly attendancePercentage = computed(() => attendanceRate(this.attendanceCounts()));
  protected readonly overallAttendance = computed(() => attendanceRate(sumAttendance(this.attendance().data?.records ?? [])));
  protected readonly donut = computed(() => {
    const counts = this.attendanceCounts();
    const total = statuses.reduce((sum, { key }) => sum + counts[key], 0);
    if (!total) return '#ede7f5';
    let start = 0;
    const parts = statuses.filter(({ key }) => counts[key] > 0).map(({ key, color }) => {
      const stop = start + counts[key] / total * 100;
      const part = color + ' ' + start + '% ' + stop + '%';
      start = stop;
      return part;
    });
    return 'conic-gradient(' + parts.join(', ') + ')';
  });

  protected readonly subjectAttendance = computed(() => {
    const attendance = this.attendance().data;
    const records = new Map(attendance?.records.map(record => [record.semester_id + ':' + record.subject_id, record]));
    return (attendance?.subjects ?? []).map(subject => {
      const record = records.get(subject.semester_id + ':' + subject.subject_id);
      return {
        ...subject,
        percentage: record ? attendanceRate({
          present: Number(record.present), absent: Number(record.absent),
          late: Number(record.late), excused: Number(record.excused),
        }) : null,
      };
    });
  });

  protected readonly upcomingEvents = computed(() => (this.calendar().data ?? [])
    .filter(event => event.date >= this.campus().date)
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4));

  protected readonly weekDays = computed(() => {
    const today = this.campus().date;
    const base = new Date(today + 'T00:00:00Z');
    const monday = base.getTime() - ((base.getUTCDay() + 6) % 7) * 86_400_000;
    return Array.from({ length: 7 }, (_, index) => {
      const day = new Date(monday + index * 86_400_000);
      const iso = day.toISOString().slice(0, 10);
      return { iso, letter: 'MTWTFSS'[index], day: day.getUTCDate(), today: iso === today };
    });
  });

  protected readonly deadlines = computed(() => {
    const events = new Map<string, CalendarEvent & { time: string }>();
    for (const event of this.calendar().data ?? []) {
      if (event.deadline) {
        events.set(event.date + event.title, { ...event, time: '' });
      }
    }
    for (const exam of this.exams().data ?? []) {
      const date = exam['exam_date'];
      if (!date) continue;
      const time = exam['start_time'] ?? '';
      const title = [exam['title'], exam['subject_name']].filter(Boolean).join(' · ');
      events.set([date, time, exam['code'], title].join('|'), { title, date, time, category: 'Examination' });
    }
    const today = this.campus();
    return [...events.values()].filter(event =>
      event.date > today.date || (event.date === today.date && (!event.time || event.time >= today.time)))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).slice(0, 4);
  });

  protected readonly upcoming = computed(() => {
    const merged = new Map<string, { title: string; date: string; sub: string }>();
    for (const event of this.upcomingEvents()) merged.set(event.date + event.title, { title: event.title, date: event.date, sub: event.category });
    for (const item of this.deadlines()) merged.set(item.date + item.title, { title: item.title, date: item.date, sub: item.time || item.category });
    return [...merged.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
  });

  constructor() {
    this.loadProfile();
    this.loadAttendance();
    this.loadTimetable();
    this.loadCalendar();
    this.loadNotices();
    this.loadExams();
    interval(15_000).pipe(takeUntilDestroyed(this.destroy)).subscribe(() => {
      const date = this.campus().date;
      this.clock.set(new Date());
      if (this.campus().date !== date) this.loadTimetable();
    });
  }

  /** Also shares the student's own enrolment year with the header, as the other Student Portal pages do. */
  protected loadProfile(): void {
    this.load(this.profile, this.dashboard<Profile | null>('profile').pipe(tap(profile => {
      if (profile?.academic_year) this.yearState.ownYearName.set(profile.academic_year);
    })));
  }
  protected loadAttendance(): void { this.load(this.attendance, this.dashboard<AttendanceData>('attendance')); }
  protected loadCalendar(): void { this.load(this.calendar, this.dashboard<CalendarEvent[]>('calendar')); }
  protected loadNotices(): void { this.load(this.notices, this.dashboard<Notice[] | null>('notices')); }

  protected loadTimetable(): void {
    const date = this.campus().date;
    this.load(this.timetable, this.timetableService.list({ week_start: date, week_end: date }).pipe(map(response => response.data)));
  }

  protected loadExams(): void {
    this.load(this.exams, this.examinationService.timetable({}).pipe(map(response => response.data)));
  }

  protected openAdmitCards(dialog: HTMLDialogElement): void {
    this.loadAdmitCards();
    dialog.showModal();
  }

  protected loadAdmitCards(): void {
    this.load(this.admitCards, this.dashboard<AdmitCard[]>('admit-cards'));
  }

  private dashboard<T>(path: string): Observable<T> {
    return this.http.get<{ success: boolean; data: T }>(API_BASE_URL + '/dashboard/student/' + path, {
      withCredentials: true,
    }).pipe(map(response => {
      if (!response.success) throw new Error('Unable to load dashboard section.');
      return response.data;
    }));
  }

  private load<T>(state: ReturnType<typeof section<T>>, request: Observable<T | null>): void {
    state.set({ data: null, loading: true, error: false });
    request.pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: data => state.set({ data, loading: false, error: false }),
      error: () => state.set({ data: null, loading: false, error: true }),
    });
  }
}
