import { Injectable } from '@angular/core';

/** What the Admin sidebar remembers for one signed-in admin. */
export interface AdminSidebarState {
  collapsed: boolean;
  /** Labels of the open categories. */
  groups: string[];
  /** Scroll offset of the sidebar menu, in pixels. */
  scroll: number;
}

const KEY_PREFIX = 'eduerp.admin-sidebar.v1.';

/**
 * Keeps the Admin sidebar state across route changes (every admin route creates a new layout)
 * and across page refreshes (localStorage). Only layout preferences are stored: no record data.
 * A missing, blocked or malformed entry falls back to null, and the caller uses its defaults.
 */
@Injectable({ providedIn: 'root' })
export class AdminSidebarStateService {
  private readonly memory = new Map<number, AdminSidebarState>();
  private writeTimer: ReturnType<typeof setTimeout> | null = null;

  load(userId: number): AdminSidebarState | null {
    const cached = this.memory.get(userId);
    if (cached) return { ...cached, groups: [...cached.groups] };
    const stored = this.read(userId);
    if (stored) this.memory.set(userId, stored);
    return stored ? { ...stored, groups: [...stored.groups] } : null;
  }

  save(userId: number, patch: Partial<AdminSidebarState>, immediate = true): void {
    const current = this.memory.get(userId) ?? this.read(userId) ?? { collapsed: false, groups: [], scroll: 0 };
    const next: AdminSidebarState = { ...current, ...patch, groups: [...(patch.groups ?? current.groups)] };
    this.memory.set(userId, next);
    if (this.writeTimer) clearTimeout(this.writeTimer);
    this.writeTimer = null;
    if (immediate) this.write(userId, next);
    else this.writeTimer = setTimeout(() => { this.writeTimer = null; this.write(userId, next); }, 150);
  }

  /** Writes any pending (debounced) state now, for example before the page unloads. */
  flush(userId: number): void {
    const state = this.memory.get(userId);
    if (this.writeTimer) clearTimeout(this.writeTimer);
    this.writeTimer = null;
    if (state) this.write(userId, state);
  }

  private read(userId: number): AdminSidebarState | null {
    try {
      const raw = globalThis.localStorage?.getItem(KEY_PREFIX + userId);
      if (!raw) return null;
      const value = JSON.parse(raw) as Partial<AdminSidebarState> | null;
      if (!value || typeof value !== 'object' || typeof value.collapsed !== 'boolean' || !Array.isArray(value.groups)) return null;
      const groups = value.groups.filter((group): group is string => typeof group === 'string').slice(0, 50);
      const scroll = typeof value.scroll === 'number' && Number.isFinite(value.scroll) && value.scroll > 0 ? Math.round(value.scroll) : 0;
      return { collapsed: value.collapsed, groups, scroll };
    } catch {
      return null;
    }
  }

  private write(userId: number, state: AdminSidebarState): void {
    try {
      globalThis.localStorage?.setItem(KEY_PREFIX + userId, JSON.stringify(state));
    } catch {
      // Storage may be full or blocked; the in-memory copy still keeps the state for this visit.
    }
  }
}
