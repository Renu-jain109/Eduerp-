export interface ExaminationSchedule {
  id?: number; course_subject_id: number; subject_name?: string; subject_code?: string;
  exam_date: string; start_time: string; end_time: string; room: string | null;
  max_marks: number; passing_marks: number; invigilator_id: number | null; invigilator_name?: string;
}
export interface Examination {
  id: number; title: string; code: string; academic_year_id: number; course_id: number; semester_id: number;
  exam_type: string; status: string; academic_year_name: string; course_name: string; semester_name: string;
  schedule_count: number; first_date?: string | null; schedules?: ExaminationSchedule[];
}
export interface ExaminationInput {
  title: string; code: string; academic_year_id: number; course_id: number; semester_id: number;
  exam_type: string; status: string; schedules: ExaminationSchedule[];
}
export interface AdmitCard { id: number; admit_card_number: string; status: string; student_id: string; full_name: string; }
/** Row returned by GET /examinations/:id/eligibility (one per student per subject schedule). */
export interface EligibilityRecord {
  id: number; student_id: number; student_name: string; subject_name: string;
  eligible: number | boolean; reason: string | null; overridden_by: number | null; overridden_at: string | null;
}
export interface EligibilityComputeResult { processed: number; eligible: number; ineligible: number; }
/** Row returned by GET /examinations/:id/results (grouped per student by the API). */
export interface ResultReportRow {
  student_id: number; student_name: string; enrollment_no: string;
  subjects: { subject_name: string; marks_obtained: number | string; max_marks: number | string; passing_marks: number | string; passed: boolean }[];
  total_obtained: number; total_max: number; overall_pass: boolean;
}
