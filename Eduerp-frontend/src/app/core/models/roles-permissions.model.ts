export type RoleScope = 'system_wide' | 'academic' | 'student' | 'operations' | 'examination';
export type RoleStatus = 'active' | 'inactive';
export type PermissionAction = 'can_view' | 'can_create' | 'can_edit' | 'can_delete';

export interface AccessRole {
  id: number;
  name: string;
  description: string | null;
  scope: RoleScope;
  status: RoleStatus;
  is_system: boolean;
  users_assigned: number;
  permission_count: number;
  updated_at: string;
  updated_by_name: string;
}

export interface RolePermission {
  group_id: number;
  code: string;
  name: string;
  category: string;
  can_view: boolean;
  can_create: boolean;
  can_edit: boolean;
  can_delete: boolean;
}

export interface AccessRoleDetail extends AccessRole { permissions: RolePermission[]; }

export interface RolesSummary { total_roles: number; active_roles: number; permission_groups: number; assigned_users: number; }

export interface RolesPage { success: boolean; data: AccessRole[]; pagination: { page: number; limit: number; total: number; totalPages: number }; }

export interface RoleInput { name: string; description: string; scope: RoleScope; status: RoleStatus; }

export interface PermissionGroup { id: number; code: string; name: string; category: string; sort_order: number; }

export interface PermissionMatrix {
  roles: { id: number; name: string }[];
  rows: { group_id: number; name: string; category: string; access: boolean[] }[];
}

export interface RoleEvent {
  id: number;
  role_id: number | null;
  role_name: string;
  action: 'created' | 'updated' | 'permissions_updated' | 'activated' | 'deactivated';
  description: string;
  performer_name: string | null;
  created_at: string;
}
