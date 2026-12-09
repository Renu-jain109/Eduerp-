export type ProgressionAction = 'promote' | 'reassign' | 'graduate';
export type EnrollmentChange = {
  action: 'transfer' | 'withdraw'; source_period_id: number | null; operation_key: string; reason: string;
  course_id?: number; academic_year_id?: number; semester_id?: number;
  section_id?: number | null; batch_id?: number | null; curriculum_id?: number;
};
export interface ProgressionSubject {
  mapping_id: number;
  subject_code: string;
  subject_name: string;
  semester: number;
  state: 'passed' | 'backlog' | 'missing';
  credits: number;
  supplementary: { mark_id: number; exam_date: string; state: string }[];
}
export interface Eligibility {
  action: 'promote' | 'graduate';
  source_period_id: number | null;
  curriculum_id: number | null;
  policy_id: number | null;
  semester_number: number | null;
  eligible: boolean;
  reasons: string[];
  backlogs: number | null;
  earned_credits: number | null;
  required_credits: number | null;
  subjects?: ProgressionSubject[];
}
export interface ProgressionStudent {
  id: number; name: string; enrollment: string; status: string; enrollment_status: string;
  course_id: number; course_name: string; academic_year_id: number; academic_year: string; semester_id: number;
  section_id: number | null; batch_id: number | null; semester: string; section_name: string | null;
  completed: number; eligibility: Eligibility;
}
export interface ProgressionDetail extends ProgressionStudent {
  periods: { id: number; curriculum_id: number; academic_year_id: number; semester_id: number; section_id: number | null; batch_id: number | null;
    course_name: string; academic_year: string; semester: string; section_name: string | null; batch_name: string | null;
    curriculum_title: string; opened_at: string; closed_at: string | null }[];
  history: { id: number; action: string; performer: string; created_at: string; policy_id: number | null;
    source_period_id: number | null; target_period_id: number | null; evidence: { earned_credits?: number; backlogs?: number; reason?: string } }[];
  versions: { id: number; title: string; version_number: number; academic_year: string }[];
  supplementarySchedule: { id: number; title: string; status: string; subject_code: string; subject_name: string; exam_date: string; start_time: string }[];
  electives: { subjects: { mapping_id: number; elective_group_id: number; subject_code: string; subject_name: string }[];
    groups: { id: number; title: string; min_choices: number; max_choices: number }[]; selected: number[] };
}
export interface ProgressionSummary { eligible: number; pending: number; backlog: number; completed: number }
export interface ProgressionEntry { student_id: number; source_period_id: number | null; policy_id?: number | null }
export interface ProgressionIntent { action: ProgressionAction; section_id: number | null; batch_id: number | null; entries: ProgressionEntry[] }
export interface ProgressionPreview {
  student_id: number; eligible: boolean; policy_id?: number | null; reasons: string[];
  earned_credits?: number | null; backlogs?: number | null;
}
export interface ProgressionPolicyInput {
  course_id: number; title: string; qualifying_exam_type: string; result_resolution: string;
  supplementary_mode: string; max_promotion_backlogs: number | null; max_graduation_backlogs: number | null;
  rollover_after_semesters: number[];
}
export interface ProgressionPolicy extends ProgressionPolicyInput {
  id: number; course_name: string; version_number: number; status: 'draft' | 'published' | 'archived';
}
