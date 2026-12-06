// Department model definitions
export interface Department {
  id: number;
  code: string;
  name: string;
  description?: string | null;
  hod_faculty_id?: number | null;
  hod_name?: string | null;
  department_email?: string | null;
  department_phone?: string | null;
  course_count?: number;
  status: 'active' | 'inactive';
  created_at?: string;
  updated_at?: string;
}

export type DepartmentInput = Omit<Department, 'id' | 'created_at' | 'updated_at' | 'hod_name' | 'course_count'>;

export interface DepartmentQuery {
  search?: string;
  status?: 'active' | 'inactive';
  page?: number;
  limit?: number;
  sortBy?: 'name' | 'code' | 'created_at';
  sortOrder?: 'asc' | 'desc';
}
