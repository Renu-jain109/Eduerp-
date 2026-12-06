import { API_BASE_URL } from '../api-config';
﻿import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { catchError, map, of, tap } from 'rxjs';
export type Role = 'student' | 'faculty' | 'parent' | 'admin';
export interface AuthUser { id: number; name: string; role: Role; }
interface Result { success: boolean; user: AuthUser; message?: string; }
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/auth`;
  readonly user = signal<AuthUser | null>(null);
  login(role: Role, identifier: string, password: string) { return this.http.post<Result>(`${this.base}/login`, { role, identifier, password }, { withCredentials: true }).pipe(tap(r => this.user.set(r.user))); }
  activate(role: Role, identifier: string, password: string, activationCode: string) { return this.http.post<{ success: boolean; message: string }>(`${this.base}/activate`, { role, identifier, password, activationCode }, { withCredentials: true }); }
  restore() { return this.http.get<Result>(`${this.base}/me`, { withCredentials: true }).pipe(map(r => r.user), tap(user => this.user.set(user)), catchError(() => { this.user.set(null); return of(null); })); }
  logout() { return this.http.post(`${this.base}/logout`, {}, { withCredentials: true }).pipe(tap(() => this.user.set(null))); }
}
