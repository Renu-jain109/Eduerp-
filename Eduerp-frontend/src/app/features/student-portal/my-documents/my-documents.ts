import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { StudentDocument, StudentServicesService } from '../../../core/services/student-services.service';

const LABELS: Record<string, string> = { photograph: 'Photograph', identity_proof: 'Identity Proof', marksheet: 'Marksheet' };
type SortKey = 'newest' | 'oldest' | 'name' | 'size';

/** Student > My Documents: verified documents on the student's own record (uploaded and verified by the administration). */
@Component({ selector: 'app-my-documents', imports: [RouterLink], styleUrls: ['../student-page.css', './my-documents.css'], templateUrl: './my-documents.html' })
export class MyDocuments implements OnInit {
  private readonly api = inject(StudentServicesService);
  private readonly dr = inject(DestroyRef);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly rows = signal<StudentDocument[]>([]);
  readonly search = signal('');
  readonly busy = signal<number | null>(null);
  readonly toast = signal('');
  readonly category = signal('');
  readonly sortBy = signal<SortKey>('newest');
  readonly view = signal<'list' | 'grid'>('list');
  readonly selectedId = signal<number | null>(null);

  readonly categories = computed(() => {
    const counts = new Map<string, number>();
    for (const r of this.rows()) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
    return [...counts.entries()].map(([id, count]) => ({ id, count })).sort((a, b) => this.label(a.id).localeCompare(this.label(b.id)));
  });
  readonly verifiedCount = computed(() => this.rows().filter(r => r.status === 'verified').length);
  /** Documents uploaded in the last 30 days. */
  readonly recentCount = computed(() => {
    const since = Date.now() - 30 * 86_400_000;
    return this.rows().filter(r => new Date(r.uploaded_at).getTime() >= since).length;
  });
  readonly visible = computed(() => {
    const q = this.search().trim().toLowerCase(), c = this.category(), s = this.sortBy();
    const list = this.rows().filter(r => (!c || r.category === c) && (!q || r.original_filename.toLowerCase().includes(q)));
    const cmp: Record<SortKey, (a: StudentDocument, b: StudentDocument) => number> = {
      newest: (a, b) => b.uploaded_at.localeCompare(a.uploaded_at), oldest: (a, b) => a.uploaded_at.localeCompare(b.uploaded_at),
      name: (a, b) => a.original_filename.localeCompare(b.original_filename), size: (a, b) => b.byte_size - a.byte_size,
    };
    return [...list].sort(cmp[s]);
  });
  readonly selected = computed(() => this.visible().find(r => r.id === this.selectedId()) ?? this.visible()[0] ?? null);

  ngOnInit(): void { this.load(); }
  load(): void {
    this.loading.set(true); this.error.set('');
    this.api.documents(this.search().trim()).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.rows.set(d ?? []); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set('Could not load your documents.'); },
    });
  }
  open(d: StudentDocument, disposition: 'preview' | 'download'): void {
    this.busy.set(d.id); this.toast.set('');
    this.api.documentFile(d.id, disposition).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        if (disposition === 'preview') window.open(url, '_blank', 'noopener');
        else { const a = document.createElement('a'); a.href = url; a.download = d.original_filename; a.click(); }
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        this.busy.set(null);
      },
      error: () => { this.busy.set(null); this.toast.set('Could not open this document.'); },
    });
  }
  select(d: StudentDocument): void { this.selectedId.set(d.id); }
  setSort(v: string): void { this.sortBy.set(v as SortKey); }
  label(c: string): string { return LABELS[c] ?? c.replace(/_/g, ' ').replace(/\b\w/g, x => x.toUpperCase()); }
  size(b: number): string { return b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`; }
  /** Short file kind for the badge, taken from the real MIME type or file extension. */
  kind(d: StudentDocument): string {
    const m = (d.mime_type || '').toLowerCase();
    if (m.includes('pdf')) return 'PDF';
    if (m.startsWith('image/')) return (m.split('/')[1] || 'IMG').replace('jpeg', 'JPG').toUpperCase();
    const ext = d.original_filename.split('.').pop();
    return ext && ext !== d.original_filename ? ext.toUpperCase().slice(0, 4) : 'FILE';
  }
  date(v: string): string {
    const d = new Date(v);
    return isNaN(d.getTime()) ? (v || '').slice(0, 10) : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  }
}
