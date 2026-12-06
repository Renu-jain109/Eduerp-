import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { expand, of, reduce } from 'rxjs';
import { API_BASE_URL } from '../../core/api-config';
import { openRecordLink } from '../../core/open-record-link';
import { AcademicYear } from '../../core/models/academic-year.model';
import { Course } from '../../core/models/course.model';
import { SemesterDirectoryRecord as Semester, SemesterSummary } from '../../core/models/semester.model';
import { SemesterService } from '../../core/services/semester.service';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';
import { BulkSelection } from '../../shared/bulk-selection';
type RelatedItem = { id: number; name?: string; full_name?: string; code?: string; faculty_code?: string; semester_number?: number | null; status?: string };
type RelatedPage = { success: boolean; data: RelatedItem[]; pagination: { total: number; totalPages: number } };
@Component({ selector: 'app-semesters', imports: [DatePipe, NgTemplateOutlet, ReactiveFormsModule, SuccessToastComponent], templateUrl: './semesters.html', styleUrls: ['../academic-structure/academic-structure.css', '../academic-structure/academic-cards.css', './semesters.css'] })
export class Semesters implements OnInit {
  constructor() {
    openRecordLink(id => this.service.get(id), record => this.open(record, true), message => this.error.set(message));
    this.yearService.onViewingYearChange(year => {
      if (year !== null) this.selectYear(year);
    });
  }
    private readonly service = inject(SemesterService); private readonly http = inject(HttpClient); private readonly fb = inject(FormBuilder); private readonly notifications = inject(SuccessToastService);
    @ViewChild('formDialog') formDialog?: ElementRef<HTMLDialogElement>; @ViewChild('confirmDialog') confirmDialog?: ElementRef<HTMLDialogElement>; @ViewChild('relatedDialog') relatedDialog?: ElementRef<HTMLDialogElement>;
    readonly bulk = new BulkSelection(); readonly items = signal<Semester[]>([]); readonly loading = signal(false); readonly saving = signal(false); readonly error = signal(''); readonly formError = signal(''); readonly page = signal(1); readonly total = signal<number | null>(null); readonly pages = signal(0);
    readonly summary = signal<SemesterSummary | null>(null); readonly summaryLoading = signal(true); readonly summaryError = signal(false);
    readonly search = signal(''); readonly status = signal(''); readonly sort = signal('semester_number'); readonly sortOrder = signal('asc'); readonly directoryView = signal<'matrix' | 'roadmap' | 'timeline'>('matrix'); readonly selected = signal<Semester | null>(null); readonly mode = signal<'add' | 'edit' | 'view'>('add'); readonly action = signal<'archive' | 'restore'>('archive');
    readonly parents = signal<Course[]>([]); readonly parent = signal(''); readonly parentError = signal(''); private request = 0; private summaryRequest = 0;
    readonly views = [
      { id: 'matrix', label: 'Matrix Table', icon: 'view_list' },
      { id: 'roadmap', label: 'Roadmap Board', icon: 'grid_view' },
      { id: 'timeline', label: 'Academic Timeline', icon: 'view_timeline' }
    ] as const;
    readonly exporting = signal(false);
    readonly exportMessage = signal('');
    readonly exportError = signal(false);
    private appliedSearch = '';
    private readonly day = 86_400_000;
    private readonly yearService = inject(AcademicYearService);
    readonly years = signal<AcademicYear[]>([]);
    readonly yearsLoading = signal(false);
    readonly yearsError = signal('');
    readonly yearId = signal<number | null>(null);
    readonly yearIndex = computed(() => this.years().findIndex(year => year.id === this.yearId()));
    readonly selectedYear = computed(() => this.years()[this.yearIndex()]);
    readonly timelineGroups = computed(() => {
      const groups = new Map<number, Semester[]>();
      for (const item of this.items()) {
        const group = groups.get(item.course_id);
        if (group) group.push(item);
        else groups.set(item.course_id, [item]);
      }
      return [...groups].map(([id, items]) => ({ id, name: this.courseName(items[0]), items }));
    });

    hasFilteredEmptyState(): boolean {
      return this.summary()?.totals.all !== 0 && Boolean(this.appliedSearch || this.status() || this.parent());
    }

    readonly visiblePages = computed(() => {
      const count = Math.min(3, this.pages());
      const first = Math.max(1, Math.min(this.page() - 1, this.pages() - count + 1));
      return Array.from({ length: count }, (_, index) => first + index);
    });

    readonly timeline = computed(() => {
      const year = this.selectedYear();
      if (!year) return null;
      const start = Date.parse(year.start_date + 'T00:00:00Z');
      const end = Date.parse(year.end_date + 'T00:00:00Z') + this.day;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
      const month = new Date(start);
      month.setUTCDate(1);
      const months: { labelDate: number; start: number; end: number }[] = [];
      while (month.getTime() < end) {
        const labelDate = month.getTime();
        month.setUTCMonth(month.getUTCMonth() + 1);
        months.push({ labelDate, start: Math.max(start, labelDate), end: Math.min(end, month.getTime()) });
      }
      const position = (date: number) => {
        if (date >= end) return 100;
        const index = months.findIndex(month => date < month.end);
        const month = months[index];
        return 100 * (index + (Math.max(start, date) - month.start) / (month.end - month.start)) / months.length;
      };
      const today = this.today();
      return { start, end, months, position, today: today >= start && today < end ? position(today) : null };
    });

    courseName(item: Semester): string {
      return item.course_name ?? this.parentName(item.course_id);
    }

    code(item: Semester): string {
      return item.course_code && item.semester_number ? `${item.course_code}-S${item.semester_number}` : `SEM-${item.id}`;
    }

    term(item: Semester): string {
      if (!item.semester_number) return 'Unassigned';
      return item.semester_number % 2 ? 'Odd' : 'Even';
    }

    private dateRange(item: Semester) {
      const start = this.calendarDate(item.start_date);
      const end = this.calendarDate(item.end_date);
      return start !== null && end !== null && end > start ? { start, end } : null;
    }

    calendarDate(value: string): number | null {
      const timestamp = Date.parse(value + 'T00:00:00Z');
      return Number.isFinite(timestamp) ? timestamp : null;
    }

    private today(): number {
      const now = new Date();
      return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    }

    duration(item: Semester): number | null {
      const range = this.dateRange(item);
      return range ? (range.end - range.start) / this.day : null;
    }

    elapsed(item: Semester, today = this.today()): number | null {
      const range = this.dateRange(item);
      return range ? Math.round(Math.min(100, Math.max(0, 100 * (today - range.start) / (range.end - range.start)))) : null;
    }

    scheduleStatus(item: Semester, today = this.today()): string {
      const range = this.dateRange(item);
      if (!range) return 'Dates unavailable';
      if (today < range.start) return 'Upcoming';
      return today > range.end ? 'Completed' : 'Ongoing';
    }

    timelineBar(item: Semester) {
      const range = this.dateRange(item);
      const timeline = this.timeline();
      if (!range || !timeline) return null;
      const start = Math.max(range.start, timeline.start);
      const end = Math.min(range.end + this.day, timeline.end);
      if (start >= end) return null;
      const left = timeline.position(start);
      return { left, width: timeline.position(end) - left };
    }

    timelineWarnings(item: Semester): string[] {
      const warnings: string[] = [];
      const duration = this.duration(item);
      if (duration === null) warnings.push('Invalid semester dates');
      else if (duration > 366) warnings.push(`Long duration: ${duration} days`);
      const namedNumber = item.name.match(/\bsem(?:ester)?[\s-]*(\d+)\b/i);
      if (namedNumber && item.semester_number != null && Number(namedNumber[1]) !== item.semester_number) {
        warnings.push(`Name indicates semester ${namedNumber[1]}, stored number is ${item.semester_number}`);
      }
      return warnings;
    }

    setView(view: 'matrix' | 'roadmap' | 'timeline'): void {
      if (view === this.directoryView()) return;
      const timelineScopeChanged = view === 'timeline' || this.directoryView() === 'timeline';
      this.directoryView.set(view);
      this.bulk.clear();
      if (!timelineScopeChanged) return;
      this.page.set(1);
      if (view === 'timeline' && !this.years().length) this.loadYears();
      this.load();
    }

    loadYears(): void {
      if (this.yearsLoading()) return;
      this.yearsLoading.set(true);
      this.yearsError.set('');
      const fetch = (page: number) => this.yearService.list({ page, limit: 100, sortBy: 'start_date', sortOrder: 'asc' });
      fetch(1).pipe(
        expand(response => response.success && response.pagination?.page < response.pagination?.totalPages
          ? fetch(response.pagination.page + 1) : of()),
        reduce((years: AcademicYear[], response) => {
          if (!response.success || !response.pagination || !Array.isArray(response.data)) {
            throw new Error('Invalid academic years response');
          }
          return years.concat(response.data);
        }, [])
      ).subscribe({
        next: years => {
          this.years.set(years);
          const selected = years.find(year => year.id === this.yearService.viewingYearId())
            ?? years.find(year => year.is_current) ?? years.at(-1);
          this.yearId.set(selected?.id ?? null);
          this.yearsLoading.set(false);
          if (this.directoryView() === 'timeline') this.load();
        },
        error: error => {
          this.yearsLoading.set(false);
          this.yearsError.set(this.message(error, 'Unable to load academic years.'));
        }
      });
    }

    selectYear(id: number): void {
      if (!this.years().some(year => year.id === id) || id === this.yearId()) return;
      this.yearId.set(id);
      this.page.set(1);
      if (this.directoryView() === 'timeline') this.load();
    }

    moveYear(offset: number): void {
      const year = this.years()[this.yearIndex() + offset];
      if (year) this.selectYear(year.id);
    }

    readonly relatedItems = signal<RelatedItem[]>([]); readonly relatedLoading = signal(false); readonly relatedError = signal(''); readonly relatedPage = signal(1); readonly relatedPages = signal(0); readonly relatedTotal = signal(0); readonly relatedTitle = signal(''); readonly relatedOwner = signal(''); private relatedSeq = 0; private relatedKind: 'subjects' | 'sections' = 'subjects'; private relatedId = 0;
    readonly form=this.fb.nonNullable.group({name:['',[Validators.required,Validators.pattern(/\S/)]],status:['active'],course_id:[0],semester_number:[0],start_date:[''],end_date:['']});
    ngOnInit():void{const id=new URLSearchParams(window.location.search).get('course_id');if(id&&/^\d+$/.test(id))this.parent.set(id);this.load();this.refreshSummary();this.loadParents();if(new URLSearchParams(window.location.search).get('action')==='new')setTimeout(()=>this.open(),350);}
    load(): void {
      this.bulk.clear();
      const seq = ++this.request;
      this.error.set('');
      if (this.directoryView() === 'timeline' && !this.timeline()) {
        this.items.set([]);
        this.total.set(null);
        this.pages.set(0);
        this.loading.set(false);
        return;
      }
      this.loading.set(true);
      this.service.list({ page: this.page(), limit: 10, ...this.directoryQuery() }).subscribe({
        next: response => {
          if (seq !== this.request) return;
          const pagination = response.pagination;
          if (!response.success || !Array.isArray(response.data) || !pagination ||
              !Number.isInteger(pagination.total) || !Number.isInteger(pagination.totalPages)) {
            this.loading.set(false);
            this.total.set(null);
            this.error.set('The server returned an unexpected response.');
            return;
          }
          if (pagination.totalPages && this.page() > pagination.totalPages) {
            this.page.set(pagination.totalPages);
            this.load();
            return;
          }
          if (!pagination.totalPages) this.page.set(1);
          this.items.set(response.data);
          this.total.set(pagination.total);
          this.pages.set(pagination.totalPages);
          this.loading.set(false);
        },
        error: error => {
          if (seq !== this.request) return;
          this.loading.set(false);
          this.total.set(null);
          this.error.set(this.message(error, 'Unable to load records.'));
        }
      });
    }
    refreshSummary(): void {
      const seq = ++this.summaryRequest;
      this.summaryLoading.set(true);
      this.summaryError.set(false);
      this.service.summary().subscribe({
        next: response => {
          if (seq !== this.summaryRequest) return;
          if (response.success && response.data?.totals && Array.isArray(response.data.courses)) {
            this.summary.set(response.data);
          } else {
            this.summaryError.set(true);
          }
          this.summaryLoading.set(false);
        },
        error: () => {
          if (seq !== this.summaryRequest) return;
          this.summaryError.set(true);
          this.summaryLoading.set(false);
        }
      });
    }

    private directoryQuery() {
      return {
        search: this.appliedSearch, status: this.status(), courseId: this.parent(),
        sortBy: this.sort(), sortOrder: this.sortOrder(),
        ...(this.directoryView() === 'timeline' && this.yearId() !== null ? { academicYearId: this.yearId()! } : {})
      };
    }

    apply(): void {
      this.appliedSearch = this.search().trim();
      this.page.set(1);
      this.load();
    }

    clearFilters(): void {
      this.search.set('');
      this.status.set('');
      this.parent.set('');
      this.sort.set('semester_number');
      this.sortOrder.set('asc');
      this.apply();
    }

    changePage(delta: number): void {
      const page = this.page() + delta;
      if (!this.loading() && page >= 1 && page <= this.pages()) {
        this.page.set(page);
        this.load();
      }
    }

    exportSchedule(): void {
      if (this.exporting() || (this.directoryView() === 'timeline' && !this.timeline())) return;
      this.exporting.set(true);
      this.exportError.set(false);
      this.exportMessage.set('');
      const query = this.directoryQuery();
      const fetch = (page: number) => this.service.list({ ...query, page, limit: 100 });
      fetch(1).pipe(
        expand(response => response.success && response.pagination?.page < response.pagination?.totalPages
          ? fetch(response.pagination.page + 1) : of()),
        reduce((items: Semester[], response) => {
          if (!response.success || !response.pagination || !Array.isArray(response.data)) {
            throw new Error('Invalid semester response');
          }
          items.push(...response.data);
          return items;
        }, [])
      ).subscribe({
        next: items => {
          this.exporting.set(false);
          if (!items.length) {
            this.exportMessage.set('No matching semesters to export.');
            return;
          }
          const today = this.today();
          const rows = [
            ['Code', 'Semester', 'Semester Number', 'Course / Program', 'Term Cycle', 'Start Date',
              'End Date', 'Duration (Days)', 'Curriculum Credits', 'Mapped Subjects', 'Time Elapsed (%)',
              'Administrative Status', 'Schedule Status'],
            ...items.map(item => [this.code(item), item.name, item.semester_number, this.courseName(item),
              this.term(item), item.start_date, item.end_date, this.duration(item),
              item.curriculum_credits, item.mapped_subject_count, this.elapsed(item, today),
              item.status, this.scheduleStatus(item, today)])
          ];
          const csv = rows.map(row => row.map(value => {
            const text = String(value ?? '');
            const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
            return '"' + safe.replace(/"/g, '""') + '"';
          }).join(',')).join('\r\n');
          const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
          const link = document.createElement('a');
          link.href = url;
          link.download = 'semester-schedule.csv';
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          this.exportMessage.set(`Exported ${items.length} semester records.`);
        },
        error: error => {
          this.exporting.set(false);
          this.exportError.set(true);
          this.exportMessage.set(this.message(error, 'Unable to export the semester schedule.'));
        }
      });
    }

    loadParents():void{this.parentError.set('');const get=(page:number)=>this.http.get<{success:boolean;data:Course[];pagination:{page:number;totalPages:number}}>(`${API_BASE_URL}/courses`,{params:new HttpParams().set('page',page).set('limit',100),withCredentials:true});get(1).pipe(expand(r=>r.success&&r.pagination&&r.pagination.page<r.pagination.totalPages?get(r.pagination.page+1):of()),reduce((all:Course[],r)=>{if(!r.success||!Array.isArray(r.data)||!r.pagination)throw Error();return [...all,...r.data]},[])).subscribe({next:r=>this.parents.set(r),error:()=>{this.parents.set([]);this.parentError.set('Unable to load courses. Retry before saving.')}})}
    parentName(id:number|undefined):string{return this.parents().find(p=>p.id===id)?.name??'Unavailable'}
    open(item?:Semester,view=false):void{this.selected.set(item??null);this.mode.set(view?'view':item?'edit':'add');this.formError.set('');this.form.reset({name:item?.name??'',status:item?.status??'active',course_id:item?.course_id??0,semester_number:item?.semester_number??0,start_date:item?.start_date??'',end_date:item?.end_date??''});this.formDialog?.nativeElement.showModal()}
    closeForm():void{if(!this.saving())this.formDialog?.nativeElement.close()}
    save():void{if(this.mode()==='view'||this.saving())return;const v=this.form.getRawValue();this.form.markAllAsTouched();this.formError.set('');if(this.form.invalid||v.name.trim().length>50){this.formError.set('Enter a valid name within the allowed length.');return}const course=this.parents().find(p=>p.id===Number(v.course_id));if(!course||!Number.isInteger(v.semester_number)||v.semester_number<1||v.semester_number>course.total_semesters||!/^\d{4}-\d{2}-\d{2}$/.test(v.start_date)||!/^\d{4}-\d{2}-\d{2}$/.test(v.end_date)||v.end_date<=v.start_date){this.formError.set('Select a course, a valid semester number within its total, and an end date after the start date.');return}if(this.parentError()){this.formError.set(this.parentError());return}const current=this.selected();const data={name:v.name.trim(),status:v.status as 'active'|'inactive',course_id:Number(v.course_id),semester_number:Number(v.semester_number),start_date:v.start_date,end_date:v.end_date};this.saving.set(true);(current?this.service.update(current.id,data):this.service.create(data)).subscribe({next:r=>{this.saving.set(false);if(!r.success){this.formError.set(r.message||'Unable to save.');return}this.formDialog?.nativeElement.close();this.notifications.success('Semester '+(current?'updated':'created')+' successfully.');if(!current)this.page.set(1);this.load();this.refreshSummary()},error:e=>{this.saving.set(false);this.formError.set(this.message(e,'Unable to save.'))}})}
    confirm(item: Semester, action: 'archive' | 'restore'): void { this.selected.set(item); this.action.set(action); this.formError.set(''); this.confirmDialog?.nativeElement.showModal() } closeConfirm(): void { if (!this.saving()) this.confirmDialog?.nativeElement.close() }
    perform(): void { const item = this.selected(); if (!item || this.saving()) return; const action = this.action(); this.saving.set(true); this.formError.set(''); (action === 'archive' ? this.service.archive(item.id) : this.service.restore(item.id)).subscribe({ next: r => { this.saving.set(false); if (!r.success) { this.formError.set(r.message || 'Unable to update status.'); return } this.confirmDialog?.nativeElement.close(); this.notifications.success('Semester ' + (action === 'archive' ? 'deactivated' : 'activated') + ' successfully.'); this.load(); this.refreshSummary() }, error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to update status.')) } }) }
    runBulk(action: 'archive' | 'restore'): void { this.bulk.run(this.items(), action, item => action === 'archive' ? this.service.archive(item.id) : this.service.restore(item.id), () => { this.load(); this.refreshSummary() }) }
    private message(e: HttpErrorResponse, fallback: string): string { const details = e.error?.errors; if (Array.isArray(details) && details.length) return details.map((x: { msg?: string; message?: string }) => x.message || x.msg).filter(Boolean).join(' '); return typeof e.error?.message === 'string' ? e.error.message : fallback }
    openRelated(item: Semester, kind: 'subjects' | 'sections'): void { this.relatedKind = kind; this.relatedId = item.id; this.relatedOwner.set(item.name); this.relatedTitle.set(kind === 'subjects' ? 'Subjects' : 'Sections'); this.relatedPage.set(1); this.relatedItems.set([]); this.relatedDialog?.nativeElement.showModal(); this.loadRelated() }
    closeRelated(): void { this.relatedSeq++; this.relatedLoading.set(false); this.relatedDialog?.nativeElement.close() }
    loadRelated(): void { const seq = ++this.relatedSeq; this.relatedLoading.set(true); this.relatedError.set(''); const key = 'semester_id'; const params = new HttpParams().set('page', this.relatedPage()).set('limit', 10).set(key, this.relatedId); this.http.get<RelatedPage>(`${API_BASE_URL}/${this.relatedKind}`, { params, withCredentials: true }).subscribe({ next: r => { if (seq !== this.relatedSeq) return; this.relatedLoading.set(false); if (!r.success || !Array.isArray(r.data) || !r.pagination) { this.relatedError.set('The server returned an unexpected response.'); return } this.relatedItems.set(r.data); this.relatedPages.set(r.pagination.totalPages); this.relatedTotal.set(r.pagination.total) }, error: e => { if (seq === this.relatedSeq) { this.relatedLoading.set(false); this.relatedError.set(this.message(e, 'Unable to load related records.')) } } }) }
    moveRelated(delta: number): void { const p = this.relatedPage() + delta; if (!this.relatedLoading() && p >= 1 && p <= this.relatedPages()) { this.relatedPage.set(p); this.loadRelated() } }
}
