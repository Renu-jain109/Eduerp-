import { Component, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { catchError, of } from 'rxjs';
import { Parent, ParentDetail, ParentQuery, LinkedStudent, ParentRelationshipType } from '../../core/models/parent.model';
import { Student } from '../../core/models/student.model';
import { StudentService } from '../../core/services/student.service';
import { ParentService } from '../../core/services/parent.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

@Component({ selector: 'app-parents', imports: [ReactiveFormsModule, SuccessToastComponent], styleUrls: ['../admin-directory.css', './parents.css'], templateUrl: './parents.html' })
export class Parents {
  private readonly fb = inject(FormBuilder);
  private readonly service = inject(ParentService);
  private readonly students = inject(StudentService);
  private readonly notifications = inject(SuccessToastService);

  @ViewChild('parentDialog') private parentDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('archiveDialog') private archiveDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('restoreDialog') private restoreDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('unlinkDialog') private unlinkDialog?: ElementRef<HTMLDialogElement>;

  readonly addEditForm = this.fb.nonNullable.group({
    full_name: ['', [Validators.required, Validators.pattern(/\S/)]],
    email: ['', Validators.email],
    mobile: [''],
    relationship_type: this.fb.nonNullable.control<ParentRelationshipType | ''>('', Validators.required),
    status: ['active']
  });

  // ── Table ──
  readonly items = signal<Parent[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly serviceAvailable = signal(false);
  readonly error = signal('');
  readonly formError = signal('');
  readonly formStudentOptions = signal<Student[]>([]);
  readonly formStudentLoading = signal(false);
  readonly formStudentError = signal('');
  readonly selectedStudentIdentityIds = signal<number[]>([]);
  readonly editing = signal<Parent | null>(null);
  readonly viewingDetail = signal<ParentDetail | null>(null);
  readonly viewLoading = signal(false);
  readonly selected = signal<Parent | null>(null);
  readonly page = signal(1);
  readonly total = signal<number | null>(null);
  readonly totalPages = signal(0);

  // Fix 2 – default '' = All Statuses
  readonly search = signal('');
  readonly filterStatus = signal<'' | 'active' | 'inactive'>('');
  readonly sort = signal<'name' | 'parent_id' | 'created_at'>('created_at');

  // Fix 4 – skeleton loading for summary cards
  readonly totalParents = signal<number | null>(null);
  readonly activeParents = signal<number | null>(null);
  readonly totalLinkedStudents = signal<number | null>(null);
  readonly revokedSessions = signal<number | null>(null);
  readonly summaryLoading = signal(true);
  readonly summaryError = signal(false);
  private summarySeq = 0;
  readonly viewMode = signal<'list' | 'grid' | 'card'>('list');

  readonly unlinkingId = signal<number | null>(null);
  readonly unlinkTarget = signal<LinkedStudent | null>(null);
  readonly relationshipError = signal('');
  readonly linking = signal(false);
  readonly showStudentSelector = signal(false);
  readonly studentSearch = signal('');
  readonly studentResults = signal<Student[]>([]);
  readonly studentLoading = signal(false);
  readonly studentPage = signal(1);
  readonly studentPages = signal(0);
  readonly verificationConfirmed = signal(false);
  private studentRequest = 0;
  private formStudentRequest = 0;
  private loadRequest = 0;

  constructor() { this.load(); this.refreshSummary(); }

  // ── Summary ──────────────────────────────────
  refreshSummary(): void {
    const seq = ++this.summarySeq;
    this.summaryLoading.set(true);
    this.service.getSummary().pipe(catchError(() => of(null))).subscribe(res => {
      if (seq !== this.summarySeq) return;
      if (res?.success && res.data) {
        // Preserve previous values on failure so background refresh never flashes "Unavailable"
        this.totalParents.set(typeof res.data.totalParents === 'number' ? res.data.totalParents : this.totalParents());
        this.activeParents.set(typeof res.data.activeParents === 'number' ? res.data.activeParents : this.activeParents());
        this.totalLinkedStudents.set(typeof res.data.totalLinkedStudents === 'number' ? res.data.totalLinkedStudents : this.totalLinkedStudents());
        this.revokedSessions.set(typeof res.data.revokedSessions === 'number' ? res.data.revokedSessions : this.revokedSessions());
        this.summaryError.set(false);
      } else {
        this.summaryError.set(true);
      }
      this.summaryLoading.set(false);
    });
  }

  // ── Table load ───────────────────────────────
  load(): void {
    const request = ++this.loadRequest;
    this.loading.set(true); this.error.set('');
    const q: ParentQuery = {
      search: this.search().trim() || undefined,
      status: this.filterStatus() || undefined,
      page: this.page(), limit: 10,
      sortBy: this.sort(), sortOrder: 'desc'
    };
    this.service.list(q).subscribe({
      next: response => {
        if (request !== this.loadRequest) return;
        this.loading.set(false);
        if (!response.success || !Array.isArray(response.data) || !response.pagination ||
            !Number.isInteger(response.pagination.total) || !Number.isInteger(response.pagination.totalPages)) {
          this.serviceAvailable.set(false); this.items.set([]); this.total.set(null);
          this.error.set('The parents service returned an unexpected response.'); return;
        }
        if (response.pagination.totalPages > 0 && this.page() > response.pagination.totalPages) {
          this.page.set(response.pagination.totalPages); this.load(); return;
        }
        if (response.pagination.totalPages === 0) this.page.set(1);
        this.serviceAvailable.set(true);
        this.items.set(response.data);
        this.total.set(response.pagination.total);
        this.totalPages.set(response.pagination.totalPages);
      },
      error: (err: HttpErrorResponse) => {
        if (request !== this.loadRequest) return;
        this.loading.set(false); this.serviceAvailable.set(false); this.items.set([]); this.total.set(null);
        this.error.set(err.status === 404 || err.status === 0 ? 'Parents service is not available yet.' : 'Unable to load parents. Please try again.');
      }
    });
  }

  applyFilters(): void { this.page.set(1); this.load(); }

  // Fix 1 – Clear Filters
  clearFilters(): void {
    this.search.set('');
    this.filterStatus.set('');
    this.sort.set('created_at');
    this.page.set(1);
    this.load();
  }

  get hasActiveFilters(): boolean {
    return this.search() !== '' || this.filterStatus() !== '' || this.sort() !== 'created_at';
  }

  setSearch(v: string): void { this.search.set(v); }
  setViewMode(mode: 'list' | 'grid' | 'card'): void { this.viewMode.set(mode); }
  setFilterStatus(v: string): void { this.filterStatus.set(v === 'active' || v === 'inactive' ? v : ''); this.applyFilters(); }
  setSort(v: string): void { if (v === 'name' || v === 'parent_id' || v === 'created_at') { this.sort.set(v); this.applyFilters(); } }
  changePage(delta: number): void { const p = this.page() + delta; if (p >= 1 && p <= this.totalPages()) { this.page.set(p); this.load(); } }

  // ── Add / Edit ───────────────────────────────
  openForm(parent?: Parent): void {
    this.editing.set(parent ?? null); this.formError.set('');
    this.addEditForm.reset(parent
      ? {
          full_name: parent.full_name,
          email: parent.email ?? '',
          mobile: parent.mobile ?? '',
          relationship_type: parent.relationship_type ?? '',
          status: parent.status
        }
      : { full_name: '', email: '', mobile: '', relationship_type: '', status: 'active' }
    );
    this.selectedStudentIdentityIds.set([]);
    if (!parent) this.loadFormStudents();
    this.parentDialog?.nativeElement.showModal();
  }

  closeForm(): void {
    if (!this.saving()) {
      ++this.formStudentRequest;
      this.parentDialog?.nativeElement.close();
    }
  }

  loadFormStudents(): void {
    const request = ++this.formStudentRequest;
    this.formStudentLoading.set(true);
    this.formStudentError.set('');
    this.students.list({ status: 'active', page: 1, limit: 100, sortBy: 'name', sortOrder: 'asc' }).subscribe({
      next: response => {
        if (request !== this.formStudentRequest) return;
        this.formStudentLoading.set(false);
        if (!response.success || !Array.isArray(response.data)) {
          this.formStudentOptions.set([]);
          this.formStudentError.set('The student service returned an unexpected response.');
          return;
        }
        this.formStudentOptions.set(response.data);
      },
      error: () => {
        if (request !== this.formStudentRequest) return;
        this.formStudentLoading.set(false);
        this.formStudentOptions.set([]);
        this.formStudentError.set('Unable to load students for linking.');
      }
    });
  }

  setFormStudentSelected(identityId: number, checked: boolean): void {
    this.selectedStudentIdentityIds.update(current => checked
      ? current.includes(identityId) ? current : [...current, identityId]
      : current.filter(id => id !== identityId));
  }

  save(): void {
    this.addEditForm.markAllAsTouched();
    if (!this.serviceAvailable() || this.saving()) return;
    const v = this.addEditForm.getRawValue();
    if (!this.editing() && !v.email.trim() && !v.mobile.trim()) { this.formError.set('Provide an email address or mobile number.'); return; }
    const mobileDigits = v.mobile.replace(/\D/g, '');
    if (v.mobile.trim() && (!/^\+?[\d\s()-]+$/.test(v.mobile.trim()) || mobileDigits.length < 7 || mobileDigits.length > 15)) { this.formError.set('Enter a valid mobile number.'); return; }
    if (this.addEditForm.invalid) return;
    if (!v.relationship_type) { this.formError.set('Select a relationship.'); return; }
    this.saving.set(true); this.formError.set('');
    const editing = this.editing();
    const payload = {
      full_name: v.full_name.trim(),
      email: v.email.trim() || null,
      mobile: v.mobile.trim() || null,
      relationship_type: v.relationship_type,
      ...(editing
        ? { status: v.status }
        : { student_identity_ids: this.selectedStudentIdentityIds() })
    };
    (editing ? this.service.update(editing.id, payload) : this.service.create(payload)).subscribe({
      next: response => {
        this.saving.set(false);
        if (!response.success) { this.formError.set(response.message || 'Unable to save parent.'); return; }
        if (!editing) { this.search.set(''); this.filterStatus.set(''); this.page.set(1); this.sort.set('created_at'); }
        this.parentDialog?.nativeElement.close();
        this.notifications.success(editing ? 'Parent updated successfully.' : 'Parent created successfully.');
        this.load(); this.refreshSummary();
      },
      error: (err: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.validationMessage(err, 'Unable to save parent.')); }
    });
  }

  // ── View dialog ──────────────────────────────
  openView(parent: Parent): void {
    this.showStudentSelector.set(false); this.relationshipError.set(''); this.verificationConfirmed.set(false); ++this.studentRequest;
    this.viewingDetail.set(null); this.viewLoading.set(true);
    this.viewDialog?.nativeElement.showModal();
    this.service.get(parent.id).subscribe({
      next: res => { this.viewLoading.set(false); if (res.success) this.viewingDetail.set(res.data); },
      error: () => { this.viewLoading.set(false); this.viewDialog?.nativeElement.close(); this.error.set('Unable to load parent details.'); }
    });
  }

  closeView(): void { ++this.studentRequest; this.viewDialog?.nativeElement.close(); }

  openStudentSelector(): void {
    this.showStudentSelector.set(true); this.studentSearch.set(''); this.studentPage.set(1);
    this.verificationConfirmed.set(false); this.relationshipError.set(''); this.searchStudents();
  }

  searchStudents(): void {
    const request = ++this.studentRequest;
    this.studentLoading.set(true); this.relationshipError.set('');
    this.students.list({ search: this.studentSearch().trim() || undefined, status: 'active', page: this.studentPage(), limit: 10, sortBy: 'name', sortOrder: 'asc' }).subscribe({
      next: res => { if (request !== this.studentRequest) return; this.studentLoading.set(false); this.studentResults.set(res.data); this.studentPages.set(res.pagination.totalPages); },
      error: (err: HttpErrorResponse) => { if (request !== this.studentRequest) return; this.studentLoading.set(false); this.studentResults.set([]); this.relationshipError.set(this.validationMessage(err, 'Unable to load students.')); }
    });
  }

  searchChanged(value: string): void { this.studentSearch.set(value); this.studentPage.set(1); this.searchStudents(); }
  changeStudentPage(delta: number): void { const page = this.studentPage() + delta; if (page >= 1 && page <= this.studentPages()) { this.studentPage.set(page); this.searchStudents(); } }
  isLinked(identityId: number): boolean { return !!this.viewingDetail()?.linked_student_list.some(s => s.identity_id === identityId); }
  isUnverified(identityId: number): boolean { const match = this.viewingDetail()?.linked_student_list.find(s => s.identity_id === identityId); return !!match && !match.verified_at; }

  linkStudent(student: Student): void {
    const detail = this.viewingDetail();
    if (!detail || this.linking() || !this.verificationConfirmed() || (this.isLinked(student.identity_id) && !this.isUnverified(student.identity_id))) return;
    this.linking.set(true); this.relationshipError.set('');
    this.service.linkStudent(detail.id, student.identity_id, this.isUnverified(student.identity_id)).subscribe({
      next: res => { this.linking.set(false); if (!res.success || !res.data) { this.relationshipError.set(res.message || 'Unable to link student.'); return; } this.viewingDetail.set(res.data); this.verificationConfirmed.set(false); this.load(); this.refreshSummary(); this.notifications.success('Student linked successfully.'); },
      error: (err: HttpErrorResponse) => { this.linking.set(false); this.relationshipError.set(this.validationMessage(err, 'Unable to link student.')); }
    });
  }

  confirmUnlink(student: LinkedStudent): void { this.unlinkTarget.set(student); this.relationshipError.set(''); this.unlinkDialog?.nativeElement.showModal(); }
  closeUnlink(): void { if (this.unlinkingId() === null) this.unlinkDialog?.nativeElement.close(); }

  unlinkStudent(studentIdentityId: number): void {
    const detail = this.viewingDetail();
    if (!detail || this.unlinkingId() !== null) return;
    this.unlinkingId.set(studentIdentityId);
    this.service.unlinkStudent(detail.id, studentIdentityId).subscribe({
      next: () => {
        this.unlinkingId.set(null);
        const current = this.viewingDetail();
        if (current?.id === detail.id) { const list = current.linked_student_list.filter(s => s.identity_id !== studentIdentityId); this.viewingDetail.set({ ...current, linked_student_list: list, linked_students: list.length }); }
        this.unlinkDialog?.nativeElement.close(); this.unlinkTarget.set(null); this.notifications.success('Student unlinked successfully.');
        this.load(); this.refreshSummary();
      },
      error: (err: HttpErrorResponse) => { this.unlinkingId.set(null); this.relationshipError.set(this.validationMessage(err, 'Unable to unlink student.')); }
    });
  }

  // ── Archive / Restore ────────────────────────
  confirmArchive(parent: Parent): void { this.selected.set(parent); this.formError.set(''); this.archiveDialog?.nativeElement.showModal(); }
  closeArchive(): void { if (!this.saving()) this.archiveDialog?.nativeElement.close(); }

  archive(): void {
    const parent = this.selected();
    if (!parent || !this.serviceAvailable() || this.saving()) return;
    this.saving.set(true); this.formError.set('');
    this.service.archive(parent.id).subscribe({
      next: response => {
        this.saving.set(false);
        if (!response.success) { this.formError.set(response.message || 'Unable to archive parent.'); return; }
        this.archiveDialog?.nativeElement.close();
        this.notifications.success('Parent archived successfully.');
        this.load(); this.refreshSummary();
      },
      error: (err: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.validationMessage(err, 'Unable to archive parent.')); }
    });
  }

  confirmRestore(parent: Parent): void { this.selected.set(parent); this.formError.set(''); this.restoreDialog?.nativeElement.showModal(); }
  closeRestore(): void { if (!this.saving()) this.restoreDialog?.nativeElement.close(); }

  restore(): void {
    const parent = this.selected();
    if (!parent || !this.serviceAvailable() || this.saving()) return;
    this.saving.set(true); this.formError.set('');
    this.service.restore(parent.id).subscribe({
      next: response => {
        this.saving.set(false);
        if (!response.success) { this.formError.set(response.message || 'Unable to restore parent.'); return; }
        this.restoreDialog?.nativeElement.close();
        this.notifications.success('Parent restored successfully.');
        this.load(); this.refreshSummary();
      },
      error: (err: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.validationMessage(err, 'Unable to restore parent.')); }
    });
  }

  // ── Helpers ──────────────────────────────────
  initials(name: string): string {
    return name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('');
  }

  relationshipLabel(value: ParentRelationshipType | null | undefined): string {
    return value ? value[0].toUpperCase() + value.slice(1) : '—';
  }

  private validationMessage(error: HttpErrorResponse, fallback: string): string {
    const details = Array.isArray(error.error?.errors)
      ? error.error.errors.map((e: { message?: unknown; msg?: unknown }) =>
          typeof e.message === 'string' ? e.message : typeof e.msg === 'string' ? e.msg : ''
        ).filter(Boolean).slice(0, 4)
      : [];
    return details.length ? details.join(' ') : typeof error.error?.message === 'string' ? error.error.message : fallback;
  }
}
