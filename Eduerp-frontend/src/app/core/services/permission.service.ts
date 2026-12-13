import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { GROUP_BY_ADMIN_PATH, PermissionAction } from '../permission-map';

export interface EffectivePermissions {
  role: string;
  /** false means the role has not been configured in Roles & Permissions, so only the fixed role rules apply. */
  enforced: boolean;
  groups: Record<string, Partial<Record<PermissionAction, boolean>>>;
  /** Group codes that exist in the database. A group outside it is not enforced yet (migration not applied). */
  catalogue?: string[];
  protectedGroups: string[];
}

/**
 * Effective permissions of the signed-in user. The server is the real gate: this only decides what to show.
 * While permissions are still loading, or if they cannot be loaded, everything is shown and the server decides.
 */
@Injectable({ providedIn: 'root' })
export class PermissionService {
  private readonly http = inject(HttpClient);
  readonly permissions = signal<EffectivePermissions | null>(null);
  private loadedFor: string | null = null;

  /** Load once per user, or again after a role change. */
  refresh(userKey: string | number, force = false): void {
    const key = String(userKey);
    if (!force && this.loadedFor === key) return;
    this.loadedFor = key;
    this.http.get<{ success: boolean; data: EffectivePermissions }>(`${API_BASE_URL}/permissions/me`, { withCredentials: true })
      .subscribe({ next: (r) => this.permissions.set(r.data), error: () => this.permissions.set(null) });
  }

  clear(): void { this.permissions.set(null); this.loadedFor = null; }

  can(group: string, action: PermissionAction = 'view'): boolean {
    const p = this.permissions();
    if (!p || !p.enforced) return true;
    if (p.protectedGroups.includes(group)) return true;
    if (p.catalogue && !p.catalogue.includes(group)) return true;
    return !!p.groups[group]?.[action];
  }

  /** Can this admin portal path be opened? Unknown paths are shown (the server still decides). */
  canOpenPath(path: string | undefined): boolean {
    if (!path) return true;
    const group = GROUP_BY_ADMIN_PATH[path];
    return group ? this.can(group, 'view') : true;
  }
}
