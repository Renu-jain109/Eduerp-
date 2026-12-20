import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, WritableSignal, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, debounceTime } from 'rxjs';

import {
  FacultyMaterial, FacultyStudyMaterialsService, MATERIAL_TYPES, MaterialPage, MaterialStatus, MaterialType, MaterialUnit, MaterialVisibility, TeachingAllocation,
} from '../../../core/services/faculty-study-materials.service';

type Load = 'loading' | 'ready' | 'error' | 'forbidden' | 'empty';
const ALLOWED = ['pdf', 'ppt', 'pptx', 'doc', 'docx', 'xls', 'xlsx', 'txt', 'png', 'jpg', 'jpeg'];
const MAX_BYTES = 15 * 1024 * 1024;

/** Faculty > Teaching & Assessment > Study Materials. */
@Component({
  selector: 'app-faculty-study-materials',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './study-materials.html',
  styleUrl: './study-materials.css',
})
export class FacultyStudyMaterials implements OnInit {
  private readonly svc = inject(FacultyStudyMaterialsService);
  private readonly dr = inject(DestroyRef);
  private readonly search$ = new Subject<void>();

  readonly types = MATERIAL_TYPES;
  readonly allowed = ALLOWED.map(e => '.' + e).join(',');
  readonly state = signal<Load>('loading');
  readonly listState = signal<Load>('loading');
  readonly error = signal('');
  readonly toast = signal('');

  readonly allocations = signal<TeachingAllocation[]>([]);
  readonly allocationId = signal<number | null>(null);
  readonly units = signal<MaterialUnit[]>([]);
  readonly unitId = signal<number | null>(null);
  readonly page = signal<MaterialPage | null>(null);
  readonly selected = signal<FacultyMaterial | null>(null);
  f = { status: '' as MaterialStatus | '', material_type: '' as MaterialType | '', search: '', page: 1 };

  readonly formOpen = signal(false);
  readonly editId = signal<number | null>(null);
  readonly saving = signal(false);
  readonly formError = signal('');
  form = { title: '', description: '', material_type: 'notes' as MaterialType, visibility: 'class' as MaterialVisibility, unit_id: '' as number | '' };
  file: File | null = null;

  readonly allocation = computed(() => this.allocations().find(a => a.allocation_id === this.allocationId()) ?? null);
  readonly rows = computed(() => this.page()?.data ?? []);
  readonly summary = computed(() => this.page()?.summary ?? null);

  ngOnInit(): void {
    this.search$.pipe(debounceTime(300), takeUntilDestroyed(this.dr)).subscribe(() => { this.f.page = 1; this.load(); });
    this.svc.allocations().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: a => {
        this.allocations.set(a);
        if (!a.length) { this.state.set('empty'); return; }
        this.state.set('ready');
        this.pick(a[0].allocation_id);
      },
      error: (e: HttpErrorResponse) => this.fail(e, this.state),
    });
  }

  private fail(e: HttpErrorResponse, target: WritableSignal<Load>): void {
    target.set(e.status === 401 || e.status === 403 ? 'forbidden' : 'error');
    this.error.set(e.error?.message || 'Could not load study materials.');
  }
  flash(m: string): void { this.toast.set(m); setTimeout(() => { if (this.toast() === m) this.toast.set(''); }, 3500); }

  pick(id: number | string): void {
    this.allocationId.set(Number(id)); this.unitId.set(null); this.selected.set(null); this.f.page = 1;
    this.loadUnits(); this.load();
  }
  loadUnits(): void {
    const id = this.allocationId(); if (!id) return;
    this.svc.units(id).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: u => this.units.set(u), error: () => this.units.set([]) });
  }
  load(): void {
    const id = this.allocationId(); if (!id) return;
    this.listState.set('loading');
    this.svc.list({ allocation_id: id, unit_id: this.unitId(), status: this.f.status, material_type: this.f.material_type, search: this.f.search.trim(), page: this.f.page, limit: 10 })
      .pipe(takeUntilDestroyed(this.dr)).subscribe({
        next: p => {
          this.page.set(p); this.listState.set('ready');
          const sel = this.selected(); this.selected.set(sel ? p.data.find(m => m.id === sel.id) ?? null : p.data[0] ?? null);
        },
        error: (e: HttpErrorResponse) => this.fail(e, this.listState),
      });
  }
  chooseUnit(id: number | null): void { this.unitId.set(this.unitId() === id ? null : id); this.f.page = 1; this.load(); }
  filter(): void { this.f.page = 1; this.load(); }
  onSearch(): void { this.search$.next(); }
  goTo(p: number): void { const t = this.page()?.pagination.totalPages ?? 1; if (p < 1 || p > t) return; this.f.page = p; this.load(); }

  ext(m: FacultyMaterial): string { return (m.original_filename?.split('.').pop() ?? '').toUpperCase() || '—'; }
  typeLabel(t: string): string { return t.replace('_', ' '); }
  statusLabel(s: MaterialStatus): string { return { pending: 'Unpublished', published: 'Published', rejected: 'Changes needed', archived: 'Archived' }[s]; }
  visibilityLabel(v: MaterialVisibility): string { return v === 'class' ? 'Class only' : 'All my sections'; }
  size(b: number | null): string { if (b == null) return ''; return b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`; }
  editable(m: FacultyMaterial): boolean { return m.status === 'pending' || m.status === 'rejected'; }

  openForm(m?: FacultyMaterial): void {
    this.formError.set(''); this.file = null;
    if (m) {
      this.editId.set(m.id);
      this.form = { title: m.title, description: m.description ?? '', material_type: m.material_type, visibility: 'class', unit_id: m.unit_id ?? '' };
    } else {
      this.editId.set(null);
      this.form = { title: '', description: '', material_type: 'notes', visibility: 'class', unit_id: this.unitId() ?? '' };
    }
    this.formOpen.set(true);
  }
  onFile(ev: Event): void {
    const f = (ev.target as HTMLInputElement).files?.[0] ?? null;
    this.formError.set('');
    if (!f) { this.file = null; return; }
    const e = f.name.split('.').pop()?.toLowerCase() ?? '';
    if (!ALLOWED.includes(e)) { this.formError.set(`Upload one of: ${ALLOWED.join(', ')}.`); this.file = null; return; }
    if (f.size > MAX_BYTES) { this.formError.set('The file is larger than 15 MB.'); this.file = null; return; }
    this.file = f;
    if (!this.form.title.trim()) this.form.title = f.name.replace(/\.[^.]+$/, '');
  }
  save(): void {
    const id = this.allocationId(); if (!id) return;
    if (this.form.title.trim().length < 3) { this.formError.set('Enter a title (at least 3 characters).'); return; }
    if (!this.editId() && !this.file) { this.formError.set('Choose a file to upload.'); return; }
    const body = { allocation_id: id, title: this.form.title.trim(), description: this.form.description.trim() || null, material_type: this.form.material_type,
      visibility: this.form.visibility, unit_id: this.form.unit_id ? Number(this.form.unit_id) : null };
    this.saving.set(true); this.formError.set('');
    const edit = this.editId();
    const req = edit ? this.svc.update(edit, body) : this.svc.create(body);
    req.pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: m => {
        if (!this.file) return this.done(edit ? 'Material updated.' : 'Material saved.', m);
        this.svc.upload(m.id, this.file).pipe(takeUntilDestroyed(this.dr)).subscribe({
          next: u => this.done(edit ? 'Material updated.' : 'Material uploaded. Publish it when ready.', u),
          error: (e: HttpErrorResponse) => { this.saving.set(false); this.formError.set(e.error?.message || 'The file upload failed. The details were saved; try the file again.'); this.editId.set(m.id); this.load(); },
        });
      },
      error: (e: HttpErrorResponse) => { this.saving.set(false); this.formError.set(e.error?.message || 'Could not save the material.'); },
    });
  }
  private done(msg: string, m: FacultyMaterial): void {
    this.saving.set(false); this.formOpen.set(false); this.flash(msg); this.selected.set(m); this.load(); this.loadUnits();
  }
  download(m: FacultyMaterial): void {
    this.svc.download(m.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: b => { const url = URL.createObjectURL(b); const a = document.createElement('a'); a.href = url; a.download = m.original_filename || 'material'; a.click(); URL.revokeObjectURL(url); },
      error: (e: HttpErrorResponse) => this.flash(e.error?.message || 'Download failed.'),
    });
  }
  publish(m: FacultyMaterial): void {
    this.svc.publish(m.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: updated => { this.flash('Material published.'); this.selected.set(updated); this.load(); this.loadUnits(); },
      error: (e: HttpErrorResponse) => this.flash(e.error?.message || 'Could not publish the material.'),
    });
  }
  archive(m: FacultyMaterial): void {
    if (!confirm(`Stop sharing "${m.title}" with students?`)) return;
    this.svc.archive(m.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.flash('Material unshared.'); this.load(); this.loadUnits(); }, error: (e: HttpErrorResponse) => this.flash(e.error?.message || 'Could not unshare.'),
    });
  }
  remove(m: FacultyMaterial): void {
    if (!confirm(`Delete "${m.title}"?`)) return;
    this.svc.remove(m.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.flash('Material deleted.'); this.selected.set(null); this.load(); this.loadUnits(); }, error: (e: HttpErrorResponse) => this.flash(e.error?.message || 'Could not delete.'),
    });
  }
}
