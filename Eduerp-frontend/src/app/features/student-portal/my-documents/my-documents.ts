import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { StudentDocument, StudentServicesService } from '../../../core/services/student-services.service';

const LABELS: Record<string, string> = { photograph: 'Photograph', identity_proof: 'Identity Proof', marksheet: 'Marksheet' };

/** Student > My Documents: verified documents on the student's own record (uploaded and verified by the administration). */
@Component({ selector: 'app-my-documents', imports: [], styleUrl: '../student-page.css', templateUrl: './my-documents.html' })
export class MyDocuments implements OnInit {
  private readonly api = inject(StudentServicesService);
  private readonly dr = inject(DestroyRef);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly rows = signal<StudentDocument[]>([]);
  readonly search = signal('');
  readonly busy = signal<number | null>(null);
  readonly toast = signal('');

  ngOnInit(): void { this.load(); }
  load(): void {
    this.loading.set(true); this.error.set('');
    this.api.documents(this.search().trim()).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.rows.set(d ?? []); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set('Could not load your documents.'); },
    });
  }
  open(d: StudentDocument, disposition: 'preview' | 'download'): void {
    this.busy.set(d.id);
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
  label(c: string): string { return LABELS[c] ?? c.replace(/_/g, ' ').replace(/\b\w/g, x => x.toUpperCase()); }
  size(b: number): string { return b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`; }
}
