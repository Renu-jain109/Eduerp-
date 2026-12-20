export type AssessmentStatus = 'draft' | 'published' | 'locked';
export type ComponentType = 'quiz' | 'class_test' | 'assignment' | 'practical' | 'other';
export type MarkStatus = 'present' | 'absent' | 'exempted';
export type Decimal = number | string;

export interface AssessmentConfigInput {
  subject_allocation_id: number;
  academic_year_id: number;
  title: string;
  description?: string | null;
  total_weightage?: number;
}

export interface AssessmentConfig {
  id: number;
  title: string;
  status: AssessmentStatus;
  academic_year_id: number;
  academic_year_name: string;
  subject_allocation_id: number;
  total_weightage: Decimal;
  published_at: string | null;
  locked_at: string | null;
}

export interface ComponentInput {
  name: string;
  component_type: ComponentType;
  max_marks: number;
  weightage: number;
  passing_marks?: number;
  is_optional?: boolean;
  sequence?: number;
  scheduled_date?: string | null;
}

export interface AssessmentComponent extends Omit<ComponentInput, 'max_marks' | 'weightage' | 'passing_marks' | 'is_optional'> {
  id: number;
  max_marks: Decimal;
  weightage: Decimal;
  passing_marks: Decimal;
  is_optional: boolean | number;
}

export interface AssessmentDetail extends AssessmentConfig {
  description: string | null;
  components: AssessmentComponent[];
}

export interface AssessmentPage {
  success: boolean;
  data: (AssessmentConfig & { component_count: number })[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export interface MarkInput {
  studentId: number;
  marksObtained?: number | null;
  status?: MarkStatus;
  remarks?: string | null;
}

export interface AssessmentRosterEntry {
  studentId: number;
  enrollmentNumber: string;
  studentName: string;
  markId: number | null;
  marksObtained: Decimal | null;
  status: MarkStatus | null;
  remarks: string | null;
  approvedAt: string | null;
  lockedAt: string | null;
}

export interface AssessmentCorrection {
  id: number;
  old_marks: Decimal | null;
  new_marks: Decimal | null;
  old_status: MarkStatus | null;
  new_status: MarkStatus | null;
  reason: string;
  changed_at: string;
  changed_by: string | null;
}

export interface AssessmentSubmission {
  status: 'draft' | 'submitted' | 'rejected' | 'approved';
  submission: { submitted_by: number | null; submitted_at: string | null; reviewed_by: number | null; reviewed_at: string | null } | null;
  history: { id: number; action: string; reason: string | null; created_at: string; actor: string }[];
}

export interface ComponentScore {
  componentId: number;
  componentName: string;
  marksObtained: Decimal | null;
  maxMarks: Decimal;
  weightage: Decimal;
}

export interface ApprovedScore {
  studentId: number;
  totalWeightedScore: number;
  maxPossibleScore: number;
  componentBreakdown: ComponentScore[];
}

export interface StudentAssessmentScore extends ApprovedScore {
  subjectAllocationId: number;
  academicYearId: number;
  academicYearName: string;
  subjectName: string;
  subjectCode: string;
}
