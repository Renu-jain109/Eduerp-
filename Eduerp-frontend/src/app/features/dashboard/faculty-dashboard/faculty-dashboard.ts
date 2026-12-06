import { CommonModule } from '@angular/common';
import { Component, DestroyRef, inject, signal, computed, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';

import { AuthService } from '../../../core/services/auth.service';
import { DashboardService } from '../../../core/services/dashboard.service';
import { TimetableService, TimetableEntry } from '../../../core/services/timetable.service';
import { AttendanceService, TeachingAllocation } from '../../../core/services/attendance.service';
import { SubjectAllocationService, Allocation } from '../../../core/services/subject-allocation.service';
import { ExaminationService } from '../../../core/services/examination.service';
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
  status: 'marked' | 'live' | 'upcoming';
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
  private readonly auth = inject(AuthService);
  private readonly dashboard = inject(DashboardService);
  private readonly timetable = inject(TimetableService);
  private readonly attendance = inject(AttendanceService);
  private readonly allocationSvc = inject(SubjectAllocationService);
  private readonly examSvc = inject(ExaminationService);
  private readonly facultySvc = inject(FacultyService);
  private readonly destroyRef = inject(DestroyRef);

  /* ── Auth ── */
  readonly authUser = this.auth.user;
  get facultyName(): string { return this.auth.user()?.name || 'Faculty'; }
  facultyProfile = signal<Faculty | null>(null);

  /* ── Academic Year ── */
  academicYears: { id: number; label: string }[] = [];
  readonly selectedYearId = signal('');
  readonly yearsLoading = signal(true);
  readonly currentYearLabel = signal('—');

  /* ── Timetable ── */
  readonly todayEntries = signal<ClassCard[]>([]);
  readonly timetableLoading = signal(true);
  readonly selectedDateTab = signal(0); // 0 = today, 1-3 = next days
  readonly dateTabs = this.buildDateTabs();

  /* ── Allocations / KPI ── */
  readonly allocations = signal<Allocation[]>([]);
  readonly allocationsLoading = signal(true);
  readonly totalStudents = signal<number | null>(null);

  /* ── Attendance KPI ── */
  readonly avgAttendancePct = signal<number | null>(null);

  /* ── Eval queue ── */
  readonly evalItems = signal<EvalItem[]>([]);
  readonly evalTab = signal<'pending' | 'submitted' | 'published'>('pending');
  readonly evalSearch = signal('');
  readonly evalSubjectFilter = signal('');

  /* ── At-Risk ── */
  readonly atRiskStudents = signal<AtRiskStudent[]>([]);
  readonly atRiskLoading = signal(true);

  /* ── Exam duties ── */
  readonly examDuties = signal<ExamDuty[]>([]);
  readonly examDutiesLoading = signal(true);

  /* ── Toast ── */
  readonly toastMessage = signal('');

  /* ── Computed ── */
  readonly assignedCount = computed(() => this.allocations().length);
  readonly pendingEvalCount = computed(() => this.evalItems().filter(e => e.status === 'pending').length);
  readonly submittedEvalCount = computed(() => this.evalItems().filter(e => e.status === 'submitted').length);
  readonly publishedEvalCount = computed(() => this.evalItems().filter(e => e.status === 'published').length);

  readonly filteredEvalItems = computed(() => {
    const tab = this.evalTab();
    const search = this.evalSearch().toLowerCase();
    const subject = this.evalSubjectFilter();
    return this.evalItems().filter(e => {
      if (e.status !== tab) return false;
      if (subject && e.subjectCode !== subject) return false;
      if (search && !e.studentName.toLowerCase().includes(search) && !e.rollNo.toLowerCase().includes(search) && !e.assignment.toLowerCase().includes(search)) return false;
      return true;
    });
  });

  readonly uniqueSubjectCodes = computed(() => {
    const codes = [...new Set(this.allocations().map(a => a.subject_code))];
    return codes;
  });

  readonly atRiskAlertCount = computed(() => this.atRiskStudents().length);

  readonly currentDateLabel = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date());

  ngOnInit(): void {
    this.loadYears();
    this.loadFacultyProfile();
  }

  private loadFacultyProfile(): void {
    const userId = this.auth.user()?.id;
    if (!userId) return;
    this.facultySvc.list({ identity_id: userId }).pipe(
      takeUntilDestroyed(this.destroyRef),
      catchError(() => of(null))
    ).subscribe(res => {
      if (res?.data?.length) this.facultyProfile.set(res.data[0]);
    });
  }

  loadYears(): void {
    this.yearsLoading.set(true);
    this.dashboard.getAcademicYears().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: years => {
        this.yearsLoading.set(false);
        this.academicYears = years.map(y => ({ id: y.id, label: y.name }));
        const current = years.find(y => y.is_current === true || Number(y.is_current) === 1) ?? years[0];
        this.selectedYearId.set(current ? String(current.id) : '');
        this.currentYearLabel.set(current?.name ?? '—');
        this.loadDashboardData();
      },
      error: () => {
        this.yearsLoading.set(false);
        this.loadDashboardData();
      }
    });
  }

  onYearChange(id: string): void {
    this.selectedYearId.set(id);
    const yr = this.academicYears.find(y => String(y.id) === id);
    this.currentYearLabel.set(yr?.label ?? '—');
    this.loadDashboardData();
  }

  private loadDashboardData(): void {
    this.loadAllocations();
    this.loadTodayTimetable();
    this.loadAtRiskStudents();
    this.loadExamDuties();
  }

  private loadAllocations(): void {
    this.allocationsLoading.set(true);
    const userId = this.auth.user()?.id;
    if (!userId) { this.allocationsLoading.set(false); return; }

    const query: Record<string, string | number> = { status: 'active' };
    if (this.selectedYearId()) query['academic_year_id'] = this.selectedYearId();

    this.allocationSvc.list(query).pipe(
      takeUntilDestroyed(this.destroyRef),
      catchError(() => of(null))
    ).subscribe(res => {
      this.allocationsLoading.set(false);
      if (!res?.data) return;
      // Filter to current faculty by faculty_id matching identity
      const facultyId = this.facultyProfile()?.id;
      const items = facultyId ? res.data.filter(a => a.faculty_id === facultyId) : res.data;
      this.allocations.set(items);
      this.loadAttendanceSummary(items);
    });
  }

  private loadAttendanceSummary(allocs: Allocation[]): void {
    if (!allocs.length) return;
    // Pull attendance summary for first allocation as a proxy for avg
    const params: Record<string, string | number> = {};
    if (this.selectedYearId()) params['academic_year_id'] = this.selectedYearId();
    this.attendance.summary(params).pipe(
      takeUntilDestroyed(this.destroyRef),
      catchError(() => of(null))
    ).subscribe(res => {
      if (res?.data?.percentage != null) {
        this.avgAttendancePct.set(Math.round(res.data.percentage * 10) / 10);
      }
    });
  }

  private loadTodayTimetable(): void {
    this.timetableLoading.set(true);
    const today = new Date();
    const weekday = today.getDay(); // 0=Sun..6=Sat
    const query: Record<string, string> = { weekday: String(weekday) };
    if (this.selectedYearId()) query['academic_year_id'] = this.selectedYearId();

    this.timetable.list(query).pipe(
      takeUntilDestroyed(this.destroyRef),
      catchError(() => of(null))
    ).subscribe(res => {
      this.timetableLoading.set(false);
      if (!res?.data) return;

      const now = new Date();
      const nowMins = now.getHours() * 60 + now.getMinutes();

      const cards: ClassCard[] = res.data.map(e => {
        const startMins = this.timeToMins(e.start_time);
        const endMins = this.timeToMins(e.end_time);
        let status: 'marked' | 'live' | 'upcoming' = 'upcoming';
        if (nowMins >= endMins) status = 'marked';
        else if (nowMins >= startMins) status = 'live';

        return {
          id: e.id,
          subjectCode: e.subject_code,
          subjectName: e.subject_name,
          courseName: e.course_name,
          semesterName: e.semester_name,
          sectionName: e.section_name,
          batchName: e.batch_name,
          startTime: this.formatTime(e.start_time),
          endTime: this.formatTime(e.end_time),
          room: e.room,
          sessionType: e.session_type,
          allocationId: e.allocation_id,
          status,
        };
      });
      this.todayEntries.set(cards);
    });
  }

  private loadAtRiskStudents(): void {
    this.atRiskLoading.set(true);
    const params: Record<string, string | number> = {};
    if (this.selectedYearId()) params['academic_year_id'] = this.selectedYearId();

    this.attendance.report(params).pipe(
      takeUntilDestroyed(this.destroyRef),
      catchError(() => of([]))
    ).subscribe(sessions => {
      this.atRiskLoading.set(false);
      if (!sessions?.length) return;

      // Build per-student aggregated attendance from sessions
      const studentMap = new Map<number, {
        name: string; rollNo: string;
        subjectName: string; batchSection: string;
        present: number; total: number;
      }>();

      for (const s of sessions) {
        for (const r of s.records ?? []) {
          const key = r.student_id;
          const existing = studentMap.get(key);
          const pct = s.recorded > 0 ? (s.present / s.recorded) : 0;
          if (existing) {
            existing.present += r.status === 'present' ? 1 : 0;
            existing.total += 1;
          } else {
            studentMap.set(key, {
              name: r.full_name,
              rollNo: r.enrollment_id,
              subjectName: s.subject_name,
              batchSection: `${s.course_name} ${s.semester_name} • Sec ${s.section_name}`,
              present: r.status === 'present' ? 1 : 0,
              total: 1,
            });
          }
        }
      }

      const atRisk: AtRiskStudent[] = [];
      studentMap.forEach(v => {
        const pct = v.total > 0 ? (v.present / v.total) * 100 : 0;
        if (pct < 75) {
          atRisk.push({
            name: v.name,
            rollNo: v.rollNo,
            attendancePct: Math.round(pct * 10) / 10,
            subjectName: v.subjectName,
            batchSection: v.batchSection,
            statusLabel: pct < 60 ? 'Remedial lab suggested' : 'Advisory note pending',
          });
        }
      });

      this.atRiskStudents.set(atRisk.slice(0, 10));
    });
  }

  private loadExamDuties(): void {
    this.examDutiesLoading.set(true);
    const query: Record<string, string | number> = { limit: 20, page: 1 };
    if (this.selectedYearId()) query['academic_year_id'] = this.selectedYearId();

    this.examSvc.list(query).pipe(
      takeUntilDestroyed(this.destroyRef),
      catchError(() => of(null))
    ).subscribe(res => {
      this.examDutiesLoading.set(false);
      if (!res?.data) return;

      const duties: ExamDuty[] = res.data.map((e: any) => ({
        examName: e.name ?? e.title ?? 'Examination',
        date: e.start_date ?? e.date ?? '',
        time: `${e.start_time ?? '09:00'} – ${e.end_time ?? '12:00'}`,
        venue: e.venue ?? e.room ?? 'Hall TBD',
        role: e.invigilator_role ?? 'Invigilator',
        subjectCode: e.subject_code ?? '',
      }));
      this.examDuties.set(duties);
    });
  }

  /* ── Helpers ── */
  private timeToMins(t: string): number {
    const [h, m] = t.split(':').map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  }

  private formatTime(t: string): string {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    const period = (h ?? 0) >= 12 ? 'PM' : 'AM';
    const h12 = (h ?? 0) % 12 || 12;
    return `${h12}:${String(m ?? 0).padStart(2, '0')} ${period}`;
  }

  private buildDateTabs(): { label: string; short: string; date: Date }[] {
    const tabs = [];
    for (let i = 0; i < 4; i++) {
      const d = new Date();
      d.setDate(d.getDate() + i);
      tabs.push({
        label: i === 0 ? `Today (${new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: '2-digit', month: 'short' }).format(d)})` : new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: '2-digit', month: 'short' }).format(d),
        short: i === 0 ? 'Today' : new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: '2-digit', month: 'short' }).format(d),
        date: d,
      });
    }
    return tabs;
  }

  formatDateForDuty(dateStr: string): string {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(d);
  }

  get dutyMonthLabel(): string {
    return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(new Date());
  }

  /* ── Actions (emit toasts for unimplemented features) ── */
  openAttendanceRoster(card: ClassCard): void {
    this.showToast(`Opening attendance roster for ${card.subjectCode}…`);
  }

  markAttendance(): void {
    this.showToast('Mark Attendance — select a subject from your timetable.');
  }

  createAssignment(): void {
    this.showToast('Create Assignment — feature coming soon.');
  }

  openMentor(student: AtRiskStudent): void {
    this.showToast(`Opening mentoring record for ${student.name}.`);
  }

  openDutyOrder(duty: ExamDuty): void {
    this.showToast(`Duty order for "${duty.examName}" will open here.`);
  }

  gradeItem(item: EvalItem): void {
    this.showToast(`Grade panel for ${item.studentName} — ${item.assignment}`);
  }

  publishItem(item: EvalItem): void {
    this.showToast(`Publishing result for ${item.studentName} — ${item.assignment}`);
  }

  batchPublish(): void {
    this.showToast('Batch publish — graded items will be published.');
  }

  showToast(msg: string): void {
    this.toastMessage.set(msg);
    setTimeout(() => { if (this.toastMessage() === msg) this.toastMessage.set(''); }, 4000);
  }
}
