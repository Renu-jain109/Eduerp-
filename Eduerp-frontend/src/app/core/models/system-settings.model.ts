export type SettingsGroup = 'institution' | 'security' | 'notifications' | 'academic' | 'email' | 'integrations' | 'backup';

export interface InstitutionSettings {
  name: string;
  code: string;
  type: 'school' | 'college' | 'university' | 'institute';
  established_year: number | null;
  time_zone: string;
  date_format: string;
  language: string;
  portals: { parent: boolean; student: boolean; staff: boolean };
  maintenance_mode: boolean;
}

export interface SecuritySettings {
  session_timeout_minutes: number;
  password_min_length: number;
  password_require_uppercase: boolean;
  password_require_number: boolean;
  password_require_special: boolean;
}

export type NotificationChannel = 'email' | 'in_app' | 'sms';

export interface NotificationSettings {
  channels: { email: boolean; sms: boolean; in_app: boolean };
  channel_priority: NotificationChannel[];
  rules: Record<string, boolean>;
}

export interface AcademicSettings {
  default_academic_year_id: number | null;
  grading_scale_id: number | null;
  default_class_type: 'regular' | 'online' | 'hybrid';
  attendance_calculation: 'working_days' | 'total_days' | 'lectures';
}

export interface EmailSettings {
  provider: 'custom' | 'gmail' | 'outlook';
  host: string;
  port: number;
  secure: boolean;
  username: string;
  from_name: string;
  from_email: string;
  has_password: boolean;
}

export interface IntegrationSettings {
  google_workspace: { enabled: boolean; domain: string };
  microsoft_365: { enabled: boolean; tenant_id: string };
  payment_gateway: { enabled: boolean; provider: 'razorpay' | 'payu' | 'stripe' | 'other'; merchant_id: string };
}

export interface BackupSettings {
  auto_backup: boolean;
  frequency: 'daily' | 'weekly' | 'monthly';
  retention_days: number;
}

export interface SettingsBundle {
  institution: InstitutionSettings;
  security: SecuritySettings;
  notifications: NotificationSettings;
  academic: AcademicSettings;
  email: EmailSettings;
  integrations: IntegrationSettings;
  backup: BackupSettings;
}

export interface HealthCheck { key: string; label: string; ok: boolean; }
export type BackupState = 'none' | 'running' | 'up_to_date' | 'overdue' | 'failed';

export interface SystemSettingsData {
  settings: SettingsBundle;
  configured: Record<SettingsGroup, boolean>;
  updated_at: Record<SettingsGroup, string | null>;
  logo: { has_logo: boolean; updated_at: string | null };
  summary: {
    health: { percent: number; status: 'healthy' | 'attention' | 'incomplete'; checks: HealthCheck[] };
    security_policies: number;
    notification_rules: number;
    backup: { status: BackupState; last_backup_at: string | null; last_size_bytes: number | null; last_error: string | null };
  };
  options: {
    academic_years: { id: number; name: string; is_current: boolean }[];
    grading_scales: { id: number; name: string; is_default: boolean }[];
    session_minutes: number[];
    backup_retention: number[];
    smtp_ports: number[];
  };
}

export interface SettingsResponse { success: boolean; message?: string; data: SystemSettingsData; }

export interface BackupRun {
  id: number;
  status: 'running' | 'completed' | 'failed';
  trigger_type: 'manual' | 'scheduled';
  file_name: string | null;
  size_bytes: number | null;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
  file_available: boolean;
}
