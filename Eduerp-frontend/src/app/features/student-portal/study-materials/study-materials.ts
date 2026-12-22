import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { API_BASE_URL } from '../../../core/api-config';

export interface StudentMaterial {
  id: number;
  title: string;
  description: string | null;
  subject_id?: number;
  subject_code?: string | null;
  subject_name: string;
  original_filename: string;
  material_type?: string | null;
  published_at?: string | null;
  semester_number?: number | null;
  mime_type?: string | null;
  size_bytes?: number | string | null;
}

export const MATERIAL_TYPE_LABEL: Record<string, string> = {
  notes: 'Notes',
  presentation: 'Presentation',
  question_bank: 'Question Bank',
  syllabus: 'Syllabus',
  assignment: 'Assignment',
  reference: 'Reference',
  other: 'Other'
};

@Component({
  imports: [CommonModule],
  selector: 'app-study-materials',
  styleUrl: './study-materials.css',
  templateUrl: './study-materials.html',
})
export class StudyMaterials {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/study-materials/student`;

  readonly rows = signal<StudentMaterial[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly downloading = signal<number | null>(null);
  readonly bannerOk = signal(true);
  readonly loadFailed = signal(false);
  readonly view = signal<'list' | 'grid'>('list');
  readonly semesterFilter = signal('');
  readonly tabTypes = Object.keys(MATERIAL_TYPE_LABEL);

  readonly typeFilter = signal('');
  readonly subjectFilter = signal('');
  readonly formatFilter = signal('');
  readonly search = signal('');
  readonly sort = signal<'latest' | 'title'>('latest');

  readonly semesters = computed(() => [...new Set(this.rows().map(r => r.semester_number).filter((n): n is number => !!n))].sort((a, b) => a - b));
  /** Why a link could not be applied (for example a legacy name that matches several subjects). */
  readonly filterNotice = signal('');
  /** Legacy "?subject=<name>" links are resolved once the materials are loaded. */
  private pendingLegacyName = '';

  /** The stable filter key of a material: its subject id, or the name only when the server sent no id. */
  subjectKey(r: StudentMaterial): string { return r.subject_id != null ? String(r.subject_id) : `name:${r.subject_name}`; }

  /** One entry per subject (by id). A code is added to the label only when two subjects share a name. */
  readonly subjects = computed(() => {
    const byKey = new Map<string, { key: string; name: string; code: string }>();
    for (const r of this.rows()) { const key = this.subjectKey(r); if (!byKey.has(key)) byKey.set(key, { key, name: r.subject_name, code: r.subject_code ?? '' }); }
    const all = [...byKey.values()];
    return all.map(s => ({ key: s.key, label: s.code && all.filter(o => o.name === s.name).length > 1 ? `${s.name} (${s.code})` : s.name }))
      .sort((a, b) => a.label.localeCompare(b.label));
  });
  readonly types = computed(() => [...new Set(this.rows().map(r => r.material_type).filter((t): t is string => !!t))]);
  readonly formats = computed(() => {
    const map = new Map<string, number>();
    for (const r of this.rows()) { const e = this.ext(r); map.set(e, (map.get(e) ?? 0) + 1); }
    return [...map.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  });

  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const t = this.typeFilter(), s = this.subjectFilter(), f = this.formatFilter(), sem = this.semesterFilter();
    const list = this.rows().filter(r =>
      (!t || r.material_type === t) && (!s || this.subjectKey(r) === s) && (!f || this.ext(r) === f) && (!sem || String(r.semester_number) === sem) &&
      (!q || `${r.title} ${r.subject_name} ${r.description ?? ''} ${r.original_filename}`.toLowerCase().includes(q)));
    return this.sort() === 'title' ? [...list].sort((a, b) => a.title.localeCompare(b.title)) : list;
  });

  constructor() {
    // My Subjects links with "?subjectId=<id>". A legacy "?subject=<name>" is applied only when exactly one subject has that name.
    const params = inject(ActivatedRoute, { optional: true })?.snapshot.queryParamMap;
    const id = params?.get('subjectId');
    if (id && /^\d+$/.test(id)) this.subjectFilter.set(id);
    else if (params?.get('subject')) this.pendingLegacyName = params.get('subject')!;
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.loadFailed.set(false);
    this.http.get<{ data: StudentMaterial[] }>(this.base, { withCredentials: true }).subscribe({
      next: r => { this.rows.set(r.data ?? []); this.loading.set(false); this.applyLegacyName(); },
      error: () => { this.loading.set(false); this.loadFailed.set(true); this.error.set('Unable to load study materials. Please check your connection and try again.'); }
    });
  }

  private applyLegacyName(): void {
    const name = this.pendingLegacyName;
    if (!name) return;
    this.pendingLegacyName = '';
    const keys = [...new Set(this.rows().filter(r => r.subject_name === name).map(r => this.subjectKey(r)))];
    if (keys.length === 1) this.subjectFilter.set(keys[0]);
    else if (keys.length > 1) this.filterNotice.set(`More than one of your subjects is named "${name}". Pick the right one from the Subject list.`);
  }

  download(id: number, filename: string): void {
    this.downloading.set(id);
    this.error.set('');
    this.http.get(`${this.base}/${id}/download`, { withCredentials: true, responseType: 'blob' }).subscribe({
      next: data => {
        const url = URL.createObjectURL(data);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(url);
        this.downloading.set(null);
      },
      error: () => { this.downloading.set(null); this.error.set('Unable to download this material.'); }
    });
  }

  /** Only formats a browser can show by itself get a Preview button; Office files are download-only. */
  canPreview(r: StudentMaterial): boolean {
    return ['PDF', 'PNG', 'JPG', 'JPEG', 'TXT'].includes(this.ext(r));
  }

  preview(id: number): void {
    this.downloading.set(id);
    this.error.set('');
    this.http.get(`${this.base}/${id}/preview`, { withCredentials: true, responseType: 'blob' }).subscribe({
      next: data => {
        const url = URL.createObjectURL(data);
        window.open(url, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        this.downloading.set(null);
      },
      error: () => { this.downloading.set(null); this.error.set('Unable to preview this material.'); }
    });
  }

  ext(r: StudentMaterial): string {
    const m = /\.([a-z0-9]+)$/i.exec(r.original_filename || '');
    return m ? m[1].toUpperCase() : 'FILE';
  }

  typeLabel(t?: string | null): string { return t ? (MATERIAL_TYPE_LABEL[t] ?? t) : 'Material'; }

  sizeText(r: StudentMaterial): string {
    const n = Number(r.size_bytes);
    if (!n || isNaN(n)) return '';
    return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
  }

  setSort(v: string): void { this.sort.set(v === 'title' ? 'title' : 'latest'); }
  toggleFormat(name: string): void { this.formatFilter.set(this.formatFilter() === name ? '' : name); }
  clearFilters(): void { this.typeFilter.set(''); this.subjectFilter.set(''); this.formatFilter.set(''); this.semesterFilter.set(''); this.search.set(''); }
  countByType(t: string): number { return this.rows().filter(r => r.material_type === t).length; }
}
