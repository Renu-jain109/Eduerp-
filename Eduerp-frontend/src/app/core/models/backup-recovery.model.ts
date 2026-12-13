import { ActivityEntry } from './activity-log.model';

export type BackupStatus = 'running' | 'completed' | 'failed';
export type BackupType = 'manual' | 'scheduled';
export type ScheduleState = 'disabled' | 'scheduled' | 'due' | 'running';

export interface BackupItem {
  id: number;
  code: string;
  name: string;
  status: BackupStatus;
  stale: boolean;
  type: BackupType;
  created_by: string;
  started_at: string;
  finished_at: string | null;
  duration_seconds: number | null;
  size_bytes: number | null;
  error_message: string | null;
  file_available: boolean;
}

export interface BackupSummary { total: number; successful: number; failed: number; running: number; last_successful_at: string | null; }
export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface Paged<T> { success: boolean; data: T[]; pagination: Pagination; }

export interface BackupSchedule {
  auto_backup: boolean;
  frequency: 'daily' | 'weekly' | 'monthly';
  retention_days: number;
  state: ScheduleState;
  last_run_at: string | null;
  last_success_at: string | null;
  next_run_at: string | null;
  check_interval_minutes: number;
  compression: string;
  storage: string;
}

export interface IntegrityResult {
  id: number;
  code: string;
  size_bytes: number;
  checked_at: string;
  gzip_ok: boolean;
  dump_header: boolean;
  dump_complete: boolean;
  checksum: 'match' | 'mismatch' | 'no_baseline';
  uncompressed_bytes: number;
  ok: boolean;
  problem: string | null;
}

export interface ReadinessCheck { key: string; label: string; ok: boolean; unknown?: boolean; required: boolean; detail?: string | null; }
export interface Readiness { ready: boolean; checks: ReadinessCheck[]; live_restore: 'unavailable'; }

export interface RestoreStep { key: string; label: string; status: 'passed' | 'failed' | 'skipped'; detail: string | null; }
export interface RestoreResult {
  id: number;
  code: string;
  status: 'passed' | 'failed';
  error: string | null;
  steps: RestoreStep[];
  tables: { in_backup: number; in_live: number; only_in_backup: number; only_in_live: number } | null;
  duration_seconds: number;
  cleanup: 'dropped' | 'failed' | 'not_needed';
  cleanup_error?: string | null;
  leftover_database?: string | null;
  statements?: number | null;
  live_restore_performed: boolean;
}

export type BackupActivity = ActivityEntry;