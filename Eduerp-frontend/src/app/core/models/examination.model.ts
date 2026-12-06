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
