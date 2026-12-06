export type AccountStatus = 'active' | 'pending_activation' | 'suspended' | 'no_account' | 'identity_inactive';

export interface UserAccount {
  identity_id: number;
  institutional_id: string;
  full_name: string;
  email?: string | null;
  mobile?: string | null;
  identity_status: 'active' | 'inactive';
  role: 'admin' | 'student' | 'faculty' | 'parent';
  user_id?: number | null;
  user_status?: 'active' | 'suspended' | null;
  activated_at?: string | null;
  last_active?: string | null;
  latest_code_id?: number | null;
  code_expires_at?: string | null;
  code_used_at?: string | null;
  account_status: AccountStatus;
}

export interface UserAccountQuery {
  search?: string;
  role?: string;
  account_status?: AccountStatus | '';
  page?: number;
  limit?: number;
  sortBy?: 'full_name' | 'institutional_id' | 'role' | 'created_at';
  sortOrder?: 'asc' | 'desc';
}

export interface UserAccountPage {
  success: boolean;
  data: UserAccount[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export interface UserAccountResult {
  success: boolean;
  message: string;
  data: UserAccount;
}

export interface ActivationCodeResult {
  success: boolean;
  message: string;
  data: { plainCode: string };
}
