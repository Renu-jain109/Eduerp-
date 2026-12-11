import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
import {
  AccessRoleDetail, PermissionAction, PermissionGroup, PermissionMatrix, RoleEvent, RoleInput, RolesPage, RolesSummary,
} from '../models/roles-permissions.model';

type Wrapped<T> = { success: boolean; data: T };

@Injectable({ providedIn: 'root' })
export class RolesPermissionsService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/roles-permissions`;
  private readonly opts = { withCredentials: true };

  summary() { return this.http.get<Wrapped<RolesSummary>>(`${this.url}/summary`, this.opts); }

  list(filters: Record<string, string | number>) {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(filters)) if (v !== '' && v !== null && v !== undefined) params = params.set(k, v);
    return this.http.get<RolesPage>(this.url, { params, withCredentials: true });
  }

  get(id: number) { return this.http.get<Wrapped<AccessRoleDetail>>(`${this.url}/${id}`, this.opts); }
  groups() { return this.http.get<Wrapped<PermissionGroup[]>>(`${this.url}/groups`, this.opts); }
  matrix() { return this.http.get<Wrapped<PermissionMatrix>>(`${this.url}/matrix`, this.opts); }
  activity(limit = 5) { return this.http.get<Wrapped<RoleEvent[]>>(`${this.url}/activity`, { params: { limit }, withCredentials: true }); }
  create(data: RoleInput) { return this.http.post<Wrapped<AccessRoleDetail>>(this.url, data, this.opts); }
  update(id: number, data: Partial<RoleInput>) { return this.http.patch<Wrapped<AccessRoleDetail>>(`${this.url}/${id}`, data, this.opts); }
  duplicate(id: number, name?: string) { return this.http.post<Wrapped<AccessRoleDetail>>(`${this.url}/${id}/duplicate`, name ? { name } : {}, this.opts); }

  setPermissions(id: number, permissions: ({ group_id: number } & Record<PermissionAction, boolean>)[]) {
    return this.http.put<Wrapped<AccessRoleDetail>>(`${this.url}/${id}/permissions`, { permissions }, this.opts);
  }
}
