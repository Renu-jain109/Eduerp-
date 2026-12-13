export interface RosterSource<T> { available: boolean; data: T[]; }

export interface RosterAllocation {
  id: number; subject_id: number; subject_name: string; subject_code: string; course_id: number; course_name: string;
  semester_name: string; section_id: number; section_name: string; batch_id: number | null; batch_name: string | null;
  academic_year_name: string; students: number;
}
export interface RosterTimetableEntry {
  id: number; weekday: number; weekday_name: string; start_time: string; end_time: string; minutes: number; room: string;
  session_type: string; subject_name: string; subject_code: string; course_name: string; semester_name: string;
  section_name: string; batch_name: string | null;
}
export interface RosterResponsibility {
  id: number; code: string; title: string; responsibility_type: string; department_name: string; academic_year_name: string;
  start_date: string; end_date: string; hours_per_week: number | null; effective_status: string;
}
export interface RosterDutySchedule {
  id: number; responsibility_title: string; duty_date: string; start_time: string; end_time: string; location: string | null; status: string;
}
export interface RosterExamDuty {
  id: number; exam_code: string; exam_title: string; exam_type: string; exam_date: string; start_time: string; end_time: string;
  room: string | null; subject_code: string; subject_name: string;
}
export interface RosterMentee {
  id: number; status: string; allocated_on: string; student_name: string; enrollment_id: string; course_name: string; semester_name: string;
}
export interface FacultyRoster {
  faculty: { id: number; code: string; name: string; employmentStatus: string };
  summary: {
    subjects: number; courses: number; sections: number; allocations: number; weeklyTeachingHours: number;
    responsibilityHoursPerWeek: number; activeResponsibilities: number; upcomingExamDuties: number; mentees: number;
  };
  allocations: RosterSource<RosterAllocation>;
  timetable: RosterSource<RosterTimetableEntry> & { byDay: { weekday: number; name: string; hours: number }[]; weeklyHours: number };
  responsibilities: RosterSource<RosterResponsibility> & { schedules: RosterDutySchedule[] };
  examDuties: RosterSource<RosterExamDuty>;
  mentees: RosterSource<RosterMentee>;
}

export type ActivityCategory = 'profile' | 'allocation' | 'timetable' | 'attendance' | 'responsibility' | 'mentoring' | 'contribution' | 'other';
export interface FacultyActivityEvent {
  source: string; ref: number; occurred_at: string; category: ActivityCategory; action: string; title: string; description: string; actor: string | null;
}
export interface FacultyActivityPage {
  success: boolean; data: FacultyActivityEvent[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  sources: Record<string, boolean>;
}
export interface FacultyActivityQuery { search?: string; from?: string; to?: string; category?: ActivityCategory | ''; page?: number; limit?: number; }

export const ACTIVITY_CATEGORIES: { value: ActivityCategory; label: string }[] = [
  { value: 'profile', label: 'Profile' }, { value: 'allocation', label: 'Subject allocation' }, { value: 'timetable', label: 'Timetable' },
  { value: 'attendance', label: 'Attendance' }, { value: 'responsibility', label: 'Responsibilities' }, { value: 'mentoring', label: 'Mentoring' },
  { value: 'contribution', label: 'Academic contributions' }, { value: 'other', label: 'Other' },
];
