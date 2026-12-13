import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
import {
  BackupActivity, BackupItem, BackupSchedule, BackupSummary, IntegrityResult, Paged, Readiness, RestoreResult,
} from '../models/backup-recovery.model';

type Wrapped<T> = { success: boolean; message?: string; data: T };
export type Query = Record<string, string | number | null | undefined>;

@Injectable({ providedIn: 'root' })
export class BackupRecoveryService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/backup-recovery`;
  private readonly opts = { withCredentials: true };

  private params(q: Query) {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== '' && v !== null && v !== undefined) p = p.set(k, String(v));
    return { params: p, withCredentials: true };
  }

  summary() { return this.http.get<Wrapped<BackupSummary>>(`${this.url}/summary`, this.opts); }
  list(q: Query = {}) { return this.http.get<Paged<BackupItem>>(this.url, this.params(q)); }
  get(id: number) { return this.http.get<Wrapped<BackupItem>>(`${this.url}/${id}`, this.opts); }
  create() { return this.http.post<Wrapped<BackupItem>>(this.url, {}, this.opts); }
  retry(id: number) { return this.http.post<Wrapped<BackupItem>>(`${this.url}/${id}/retry`, {}, this.opts); }
  verify(id: number) { return this.http.post<Wrapped<IntegrityResult>>(`${this.url}/${id}/verify`, {}, this.opts); }
  download(id: number) { return this.http.get(`${this.url}/${id}/download`, { withCredentials: true, responseType: 'blob' }); }
  schedule() { return this.http.get<Wrapped<BackupSchedule>>(`${this.url}/schedule`, this.opts); }
  readiness() { return this.http.get<Wrapped<Readiness>>(`${this.url}/readiness`, this.opts); }
  restoreCheck(id: number) { return this.http.post<Wrapped<RestoreResult>>(`${this.url}/${id}/restore-check`, { confirm: true }, this.opts); }
  activity(q: Query = {}) { return this.http.get<Paged<BackupActivity>>(`${this.url}/activity`, this.params(q)); }
  saveSettings(body: { auto_backup: boolean; frequency: string; retention_days: number; retention_confirmation?: string }) {
    return this.http.put<Wrapped<BackupSchedule>>(`${this.url}/settings`, body, this.opts);
  }
}