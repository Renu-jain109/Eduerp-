export type ParentRelationshipType = 'father' | 'mother' | 'guardian' | 'other';

export interface ParentInput {
  full_name: string;
  email?: string | null;
  mobile?: string | null;
  relationship_type?: ParentRelationshipType | null;
  student_identity_ids?: number[];
}
export interface Parent {
  id: number;
  parent_id: string;
  identity_id: number;
  full_name: string;
  email?: string | null;
  mobile?: string | null;
  relationship_type?: ParentRelationshipType | null;
  status: 'active' | 'inactive';
  linked_students: number;
  created_at: string;
  updated_at: string;
}
export interface ParentDetail extends Parent {
  linked_student_list: LinkedStudent[];
}
export interface LinkedStudent {
  identity_id: number;
  full_name: string;
  email?: string | null;
  student_institutional_id: string;
  student_number?: string | null;
  verified_at?: string | null;
}
export interface ParentQuery {
  search?: string;
  status?: 'active' | 'inactive';
  page?: number;
  limit?: number;
  sortBy?: 'name' | 'parent_id' | 'created_at';
  sortOrder?: 'asc' | 'desc';
}
export interface ParentPage { success: boolean; data: Parent[]; pagination: { page: number; limit: number; total: number; totalPages: number }; }
export interface ParentResult { success: boolean; message: string; data: ParentDetail; }
