import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { BackupRun, SettingsGroup, SettingsResponse } from '../models/system-settings.model';

@Injectable({ providedIn: 'root' })
export class SystemSettingsService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/system-settings`;
  private readonly options = { withCredentials: true };

  load() { return this.http.get<SettingsResponse>(this.url, this.options); }
  save(group: SettingsGroup, body: unknown) { return this.http.put<SettingsResponse>(`${this.url}/${group}`, body, this.options); }

  logo() { return this.http.get(`${this.url}/logo`, { ...this.options, responseType: 'blob' }); }
  uploadLogo(file: File) {
    return this.http.put<SettingsResponse>(`${this.url}/logo`, file, { ...this.options, headers: { 'Content-Type': file.type } });
  }
  removeLogo() { return this.http.delete<SettingsResponse>(`${this.url}/logo`, this.options); }

  testEmail() { return this.http.post<{ success: boolean; message: string; data: { greeting: string } }>(`${this.url}/email/test`, {}, this.options); }

  backups() { return this.http.get<{ success: boolean; data: BackupRun[] }>(`${this.url}/backups`, this.options); }
  runBackup() { return this.http.post<{ success: boolean; message: string; data: { settings: SettingsResponse['data'] } }>(`${this.url}/backups`, {}, this.options); }
}
