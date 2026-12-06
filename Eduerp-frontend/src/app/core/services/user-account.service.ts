import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_BASE_URL } from '../api-config';
import { ActivationCodeResult, UserAccount, UserAccountPage, UserAccountQuery, UserAccountResult } from '../models/user-account.model';

@Injectable({ providedIn: 'root' })
export class UserAccountService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/user-accounts`;

  list(query: UserAccountQuery = {}): Observable<UserAccountPage> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<UserAccountPage>(this.url, { params, withCredentials: true });
  }

  get(identityId: number): Observable<UserAccountResult> {
    return this.http.get<UserAccountResult>(`${this.url}/${identityId}`, { withCredentials: true });
  }

  generateActivationCode(identityId: number): Observable<ActivationCodeResult> {
    return this.http.post<ActivationCodeResult>(`${this.url}/${identityId}/generate-activation-code`, null, { withCredentials: true });
  }

  suspend(identityId: number): Observable<{ success: boolean; message: string }> {
    return this.http.post<{ success: boolean; message: string }>(`${this.url}/${identityId}/suspend`, null, { withCredentials: true });
  }

  reactivate(identityId: number): Observable<{ success: boolean; message: string }> {
    return this.http.post<{ success: boolean; message: string }>(`${this.url}/${identityId}/reactivate`, null, { withCredentials: true });
  }

  getMyIdentity(): Observable<{ success: boolean; data: { identity_id: number | null } }> {
    return this.http.get<{ success: boolean; data: { identity_id: number | null } }>(`${this.url}/me/identity`, { withCredentials: true });
  }
}
