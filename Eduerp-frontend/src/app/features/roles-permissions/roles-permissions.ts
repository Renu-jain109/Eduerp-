import { Component, ElementRef, HostListener, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RolesPermissionsService } from '../../core/services/roles-permissions.service';
import {
  AccessRole, AccessRoleDetail, PermissionAction, PermissionMatrix, RoleEvent, RolePermission, RoleScope, RoleStatus, RolesSummary,
} from '../../core/models/roles-permissions.model';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

const SCOPE_META: Record<RoleScope, { label: string; icon: string }> = {
  system_wide: { label: 'System-wide', icon: 'public' },
  academic: { label: 'Academic', icon: 'school' },
  student: { label: 'Student', icon: 'menu_book' },
  operations: { label: 'Operations', icon: 'settings' },
  examination: { label: 'Examination', icon: 'description' },
};
const ROLE_ICON: Record<RoleScope, string> = { system_wide: 'workspace_premium', academic: 'school', student: 'person', operations: 'groups', examination: 'assignment' };
const EVENT_META: Record<RoleEvent['action'], { icon: string; tone: string; title: string }> = {
  created: { icon: 'add_circle', tone: 'violet', title: 'Role Created' },
  updated: { icon: 'edit', tone: 'violet', title: 'Role Updated' },
  permissions_updated: { icon: 'edit', tone: 'violet', title: 'Permissions Updated' },
  activated: { icon: 'check_circle', tone: 'green', title: 'Role Activated' },
  deactivated: { icon: 'pause_circle', tone: 'amber', title: 'Role Deactivated' },
};

type DraftRow = RolePermission;

@Component({
  selector: 'app-roles-permissions',
  imports: [ReactiveFormsModule, SuccessToastComponent],
  styleUrl: './roles-permissions.css',
  templateUrl: './roles-permissions.html',
})
export class RolesPermissions implements OnInit {
  private readonly service = inject(RolesPermissionsService);
  private readonly fb = inject(FormBuilder);
  private readonly toast = inject(SuccessToastService);
  @ViewChild('formDialog') private formDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('permDialog') private permDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('dupDialog') private dupDialog?: ElementRef<HTMLDialogElement>;

  readonly scopes = Object.entries(SCOPE_META).map(([value, m]) => ({ value: value as RoleScope, ...m }));
  readonly actions: { key: PermissionAction; label: string }[] = [
    { key: 'can_view', label: 'View' }, { key: 'can_create', label: 'Create' }, { key: 'can_edit', label: 'Edit' }, { key: 'can_delete', label: 'Delete' },
  ];
  readonly pageSize = 5;

  readonly summary = signal<RolesSummary | null>(null);
  readonly roles = signal<AccessRole[]>([]);
  readonly pagination = signal({ page: 1, limit: 5, total: 0, totalPages: 1 });
  readonly matrix = signal<PermissionMatrix | null>(null);
  readonly events = signal<RoleEvent[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly matrixError = signal('');
  readonly eventsError = signal('');
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly menuFor = signal<number | null>(null);

  readonly search = signal('');
  readonly status = signal('');
  readonly scope = signal('');
  readonly sort = signal('updated:desc');
  readonly page = signal(1);

  readonly editing = signal<AccessRole | null>(null);
  readonly selected = signal<AccessRoleDetail | null>(null);
  readonly permRole = signal<AccessRole | null>(null);
  readonly draft = signal<DraftRow[]>([]);
  readonly permLoading = signal(false);
  readonly permArmed = signal(false);
  readonly unconfiguredRole = computed(() => {
    const r = this.permRole();
    return !!(r?.is_system && r.permission_count === 0 && r.name !== 'Administrator');
  });
  readonly dupSource = signal<AccessRole | null>(null);
  readonly dupName = signal('');
  readonly hasFilters = computed(() => !!(this.search() || this.status() || this.scope()));
  readonly pages = computed(() => Array.from({ length: this.pagination().totalPages }, (_, i) => i + 1));
  readonly rangeText = computed(() => {
    const p = this.pagination();
    return p.total ? `Showing ${(p.page - 1) * p.limit + 1} – ${Math.min(p.total, p.page * p.limit)} of ${p.total} roles` : 'No roles to show';
  });
  readonly groupedDraft = computed(() => {
    const out: { category: string; rows: DraftRow[] }[] = [];
    for (const row of this.draft()) {
      const g = out.find((x) => x.category === row.category);
      g ? g.rows.push(row) : out.push({ category: row.category, rows: [row] });
    }
    return out;
  });
  readonly selectedModulesCount = computed(() => this.draft().filter((r) => r.can_view).length);
  readonly selectedActionsCount = computed(() =>
    this.draft().reduce((sum, r) => sum + (r.can_view ? 1 : 0) + (r.can_create ? 1 : 0) + (r.can_edit ? 1 : 0) + (r.can_delete ? 1 : 0), 0)
  );

  readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(80), Validators.pattern(/\S/)]],
    scope: ['operations' as RoleScope, Validators.required],
    status: ['active' as RoleStatus],
    description: ['', Validators.maxLength(500)],
  });

  private timer?: ReturnType<typeof setTimeout>;
  private sequence = 0;

  ngOnInit() { this.loadAll(); }

  scopeLabel(s: RoleScope) { return SCOPE_META[s].label; }
  scopeIcon(s: RoleScope) { return SCOPE_META[s].icon; }
  roleIcon(s: RoleScope) { return ROLE_ICON[s]; }
  eventMeta(a: RoleEvent['action']) { return EVENT_META[a]; }
  fmtDate(v: string) {
    const d = new Date(v);
    return isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  num(n: number) { return n.toLocaleString('en-IN'); }
  private message(e: any) { return e?.error?.errors?.[0]?.msg || e?.error?.message || 'Unable to complete the request. Please try again.'; }

  loadAll() { this.loadSummary(); this.load(); this.loadMatrix(); this.loadEvents(); }
  loadSummary() { this.service.summary().subscribe({ next: (r) => this.summary.set(r.data), error: () => this.summary.set(null) }); }
  loadMatrix() {
    this.matrixError.set('');
    this.service.matrix().subscribe({ next: (r) => this.matrix.set(r.data), error: (e) => this.matrixError.set(this.message(e)) });
  }
  loadEvents() {
    this.eventsError.set('');
    this.service.activity(5).subscribe({ next: (r) => this.events.set(r.data), error: (e) => this.eventsError.set(this.message(e)) });
  }
  load() {
    const seq = ++this.sequence;
    this.loading.set(true);
    this.error.set('');
    const [sortBy, sortOrder] = this.sort().split(':');
    this.service.list({ search: this.search().trim(), status: this.status(), scope: this.scope(), sortBy, sortOrder, page: this.page(), limit: this.pageSize }).subscribe({
      next: (r) => {
        if (seq !== this.sequence) return;
        if (r.pagination.totalPages && this.page() > r.pagination.totalPages) { this.page.set(r.pagination.totalPages); this.load(); return; }
        this.roles.set(r.data); this.pagination.set(r.pagination); this.loading.set(false);
      },
      error: (e) => { if (seq !== this.sequence) return; this.roles.set([]); this.error.set(this.message(e)); this.loading.set(false); },
    });
  }
  refreshAfterChange() { this.loadSummary(); this.load(); this.loadMatrix(); this.loadEvents(); }

  onSearch(value: string) {
    this.search.set(value);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.page.set(1); this.load(); }, 300);
  }
  setFilter(kind: 'status' | 'scope' | 'sort', value: string) { this[kind].set(value); this.page.set(1); this.load(); }
  clear() { this.search.set(''); this.status.set(''); this.scope.set(''); this.sort.set('updated:desc'); this.page.set(1); this.load(); }
  go(p: number) { const t = this.pagination().totalPages; this.page.set(Math.min(t, Math.max(1, p))); this.load(); }
  toggleSort(by: 'name' | 'users' | 'updated') {
    const [cur, dir] = this.sort().split(':');
    this.setFilter('sort', `${by}:${cur === by && dir === 'asc' ? 'desc' : 'asc'}`);
  }

  @HostListener('document:click') closeMenu() { this.menuFor.set(null); }
  toggleMenu(ev: Event, id: number) { ev.stopPropagation(); this.menuFor.set(this.menuFor() === id ? null : id); }

  openForm(role?: AccessRole) {
    this.editing.set(role ?? null);
    this.formError.set('');
    this.form.reset(role ? { name: role.name, scope: role.scope, status: role.status, description: role.description ?? '' } : { name: '', scope: 'operations', status: 'active', description: '' });
    role?.is_system ? (this.form.controls.name.disable(), this.form.controls.scope.disable()) : (this.form.controls.name.enable(), this.form.controls.scope.enable());
    this.formDialog?.nativeElement.showModal();
  }
  save() {
    if (this.saving()) return;
    this.form.markAllAsTouched();
    if (this.form.invalid) { this.formError.set('Please correct the highlighted fields.'); return; }
    const v = this.form.getRawValue();
    const cur = this.editing();
    const body = cur?.is_system ? { description: v.description.trim(), status: v.status } : { name: v.name.trim(), scope: v.scope, status: v.status, description: v.description.trim() };
    this.saving.set(true);
    const req = cur ? this.service.update(cur.id, body) : this.service.create(body as any);
    req.subscribe({
      next: (r) => {
        this.saving.set(false);
        this.formDialog?.nativeElement.close();
        this.toast.success(cur ? `${r.data.name} updated.` : `${r.data.name} created. Use Permissions to set its access.`);
        this.refreshAfterChange();
      },
      error: (e) => { this.saving.set(false); this.formError.set(this.message(e)); },
    });
  }

  openView(role: AccessRole) {
    this.selected.set({ ...role, permissions: [] });
    this.viewDialog?.nativeElement.showModal();
    this.service.get(role.id).subscribe({ next: (r) => this.selected.set(r.data), error: () => {} });
  }
  grantedCount(role: AccessRoleDetail) { return role.permissions.filter((p) => p.can_view).length; }

  openPermissions(role: AccessRole) {
    this.permRole.set(role);
    this.permArmed.set(false);
    this.draft.set([]);
    this.formError.set('');
    this.permLoading.set(true);
    this.permDialog?.nativeElement.showModal();
    this.service.get(role.id).subscribe({
      next: (r) => { this.draft.set(r.data.permissions.map((p) => ({ ...p }))); this.permLoading.set(false); },
      error: (e) => { this.permLoading.set(false); this.formError.set(this.message(e)); },
    });
  }
  toggleCell(row: DraftRow, key: PermissionAction) {
    const next = !row[key];
    this.draft.update((d) => d.map((r) => {
      if (r.group_id !== row.group_id) return r;
      const u = { ...r, [key]: next };
      if (key === 'can_view' && !next) { u.can_create = false; u.can_edit = false; u.can_delete = false; }
      if (key !== 'can_view' && next) u.can_view = true;
      return u;
    }));
  }
  isRowAll(row: DraftRow) { return this.actions.every((a) => row[a.key]); }
  toggleRowAll(row: DraftRow) {
    const all = this.isRowAll(row);
    this.draft.update((d) => d.map((r) => (r.group_id === row.group_id ? { ...r, can_view: !all, can_create: !all, can_edit: !all, can_delete: !all } : r)));
  }
  columnAll(key: PermissionAction) { return this.draft().length > 0 && this.draft().every((r) => r[key]); }
  columnIndeterminate(key: PermissionAction) {
    const rows = this.draft();
    if (!rows.length) return false;
    const checked = rows.filter((r) => r[key]).length;
    return checked > 0 && checked < rows.length;
  }
  toggleColumn(key: PermissionAction) {
    const next = !this.columnAll(key);
    this.draft.update((d) => d.map((r) => {
      const u = { ...r, [key]: next };
      if (key === 'can_view' && !next) { u.can_create = false; u.can_edit = false; u.can_delete = false; }
      if (key !== 'can_view' && next) u.can_view = true;
      return u;
    }));
  }
  savePermissions() {
    const role = this.permRole();
    if (!role || this.saving() || this.permLoading()) return;
    this.saving.set(true);
    this.formError.set('');
    const unticked = this.draft().filter((r) => !r.can_view).length;
    // A system role that has never been configured still enjoys full default access. The first save switches it to the
    // matrix, so unticked modules become restricted: warn once and require a second click to confirm.
    if (!this.permArmed() && this.unconfiguredRole() && unticked > 0) {
      this.permArmed.set(true);
      this.saving.set(false);
      this.formError.set(`This role is not configured yet and currently keeps its default access. Saving will restrict it to only the ticked modules (${unticked} unticked). Save again to confirm.`);
      return;
    }
    this.permArmed.set(false);
    const payload = this.draft().map((r) => ({ group_id: r.group_id, can_view: r.can_view, can_create: r.can_create, can_edit: r.can_edit, can_delete: r.can_delete }));
    this.service.setPermissions(role.id, payload).subscribe({
      next: () => { this.saving.set(false); this.permDialog?.nativeElement.close(); this.toast.success(`Permissions for ${role.name} saved.`); this.refreshAfterChange(); },
      error: (e) => { this.saving.set(false); this.formError.set(this.message(e)); },
    });
  }

  setStatus(role: AccessRole, status: RoleStatus) {
    if (this.saving()) return;
    this.saving.set(true);
    this.menuFor.set(null);
    this.service.update(role.id, { status }).subscribe({
      next: () => { this.saving.set(false); this.toast.success(`${role.name} ${status === 'active' ? 'activated' : 'deactivated'}.`); this.refreshAfterChange(); },
      error: (e) => { this.saving.set(false); this.error.set(this.message(e)); },
    });
  }

  openDuplicate(role: AccessRole) {
    this.menuFor.set(null);
    this.dupSource.set(role);
    this.dupName.set(`${role.name} Copy`);
    this.formError.set('');
    this.dupDialog?.nativeElement.showModal();
  }
  duplicate() {
    const src = this.dupSource();
    const name = this.dupName().trim();
    if (!src || this.saving()) return;
    if (name.length < 2) { this.formError.set('Enter a name of at least 2 characters.'); return; }
    this.saving.set(true);
    this.service.duplicate(src.id, name).subscribe({
      next: (r) => { this.saving.set(false); this.dupDialog?.nativeElement.close(); this.toast.success(`${r.data.name} created from ${src.name}.`); this.refreshAfterChange(); },
      error: (e) => { this.saving.set(false); this.formError.set(this.message(e)); },
    });
  }

  close(d: HTMLDialogElement) { d.close(); }
  retry() { this.loadAll(); }
}

