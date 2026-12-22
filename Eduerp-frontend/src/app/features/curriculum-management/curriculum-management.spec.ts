import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from '../../core/api-config';
import { CurriculumManagement } from './curriculum-management';
import { vi } from 'vitest';

describe('Curriculum Management', () => {
  beforeEach(() => TestBed.configureTestingModule({
    imports: [CurriculumManagement], providers: [provideHttpClient(), provideHttpClientTesting()],
  }));

  it('asks for confirmation before restoring an archived curriculum', () => {
    const fixture = TestBed.createComponent(CurriculumManagement);
    const http = TestBed.inject(HttpTestingController);
    const url = API_BASE_URL + '/curricula';
    const row = { id: 9, course_id: 4, academic_year_id: 5, title: 'Archived Curriculum', course_name: 'Computing',
      academic_year: '2030', status: 'archived', version_number: 1, required_credits: 6, revision: 4 };
    http.expectOne(url + '/choices').flush({ data: { courses: [], years: [], semesters: [], sections: [], batches: [] } });
    http.expectOne(url + '?sort=recent&page=1').flush({ data: [row],
      summary: { total: 1, draft: 0, published: 0, archived: 1 }, pagination: { page: 1, total: 1, totalPages: 1 } });
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const dialog = page.querySelector<HTMLDialogElement>('.compact-dialog')!;
    dialog.showModal = vi.fn();
    dialog.close = vi.fn();
    page.querySelector<HTMLButtonElement>('button[title="Restore"]')!.click();
    fixture.detectChanges();
    expect(dialog.textContent).toContain('Restore curriculum?');
    http.expectNone(url + '/9/restore');
    dialog.querySelector<HTMLButtonElement>('.primary')!.click();
    const restore = http.expectOne(url + '/9/restore');
    expect(restore.request.withCredentials).toBe(true);
    expect(restore.request.body).toEqual({ revision: 4 });
    restore.flush({ success: true, data: { id: 9 } });
    http.expectOne(url + '?sort=recent&page=1').flush({ data: [], summary: { total: 0, draft: 0, published: 0, archived: 0 },
      pagination: { page: 1, total: 0, totalPages: 0 } });
    http.expectOne(url + '/9').flush({ data: { ...row, status: 'draft', subjects: [], groups: [], prerequisites: [], distribution: [], history: [] } });
    http.verify();
  });

  it('uses credentialed, ten-record paging and renders the returned curriculum summary', () => {
    const fixture = TestBed.createComponent(CurriculumManagement);
    const http = TestBed.inject(HttpTestingController);
    const url = API_BASE_URL + '/curricula';
    fixture.detectChanges();
    http.expectOne(url + '/choices').flush({ data: { courses: [], years: [], semesters: [], sections: [], batches: [] } });
    const list = http.expectOne(url + '?sort=recent&page=1');
    expect(list.request.withCredentials).toBe(true);
    list.flush({ data: [{ id: 1, title: 'Fixture Curriculum', course_name: 'Fixture Program', academic_year: '2030', status: 'draft', version_number: 1, required_credits: 6 }],
      summary: { total: 11, draft: 11, published: 0, archived: 0 }, pagination: { page: 1, total: 11, totalPages: 2 } });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Fixture Curriculum');
    expect(fixture.nativeElement.textContent).toContain('Page 1 of 2');
    const create: HTMLButtonElement = fixture.nativeElement.querySelector('.academic-hero .primary');
    create.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.curriculum-builder h1').textContent.trim()).toBe('Create Curriculum');
    expect(fixture.nativeElement.querySelector('.curriculum-builder').textContent).toContain('Validation & Review');
    fixture.nativeElement.querySelector('.curriculum-builder header button').click();
    fixture.detectChanges();
    const next: HTMLButtonElement = fixture.nativeElement.querySelector('[aria-label="Next page"]');
    next.click();
    http.expectOne(url + '?sort=recent&page=2').flush({ data: [], summary: { total: 11, draft: 11, published: 0, archived: 0 },
      pagination: { page: 2, total: 11, totalPages: 2 } });
    http.verify();
  });

  it('searches program codes and applies a version filter across backend pages', async () => {
    const fixture = TestBed.createComponent(CurriculumManagement);
    const http = TestBed.inject(HttpTestingController);
    const url = API_BASE_URL + '/curricula';
    const summary = { total: 11, draft: 11, published: 0, archived: 0 };
    const row = { id: 11, course_id: 4, title: 'Computing Curriculum', course_name: 'Computing',
      academic_year: '2030', status: 'draft', version_number: 2, required_credits: 6 };
    fixture.detectChanges();
    http.expectOne(url + '/choices').flush({ data: { courses: [], years: [], semesters: [], sections: [], batches: [] } });
    http.expectOne(url + '?sort=recent&page=1').flush({ data: [], summary, pagination: { page: 1, total: 11, totalPages: 2 } });
    await fixture.whenStable();
    const page: HTMLElement = fixture.nativeElement;
    const search = page.querySelector<HTMLInputElement>('input[name="search"]')!;
    search.value = 'CMP';
    search.dispatchEvent(new Event('input'));
    const version = page.querySelector<HTMLInputElement>('input[name="version"]')!;
    version.value = '2';
    version.dispatchEvent(new Event('input'));
    page.querySelector<HTMLFormElement>('.academic-tools')!.dispatchEvent(new Event('submit'));
    http.expectOne(API_BASE_URL + '/courses?search=CMP&page=1&limit=50').flush({
      data: [{ id: 4, code: 'CMP', name: 'Computing' }], pagination: { page: 1, totalPages: 1 },
    });
    http.expectOne(url + '?sort=recent&page=1').flush({ data: [{ ...row, id: 1, version_number: 1 }], summary,
      pagination: { page: 1, total: 11, totalPages: 2 } });
    http.expectOne(url + '?sort=recent&page=2').flush({ data: [row], summary, pagination: { page: 2, total: 11, totalPages: 2 } });
    fixture.detectChanges();
    expect(page.querySelector('.academic-table')?.textContent).toContain('Computing Curriculum');
    expect(page.querySelector('.academic-footer')?.textContent).toContain('of 1 curriculum');
    http.verify();
  });

  it('keeps draft inputs across builder tabs and asks before discarding edits', async () => {
    const fixture = TestBed.createComponent(CurriculumManagement);
    const http = TestBed.inject(HttpTestingController);
    const url = API_BASE_URL + '/curricula';
    http.expectOne(url + '/choices').flush({ data: { courses: [], years: [], semesters: [], sections: [], batches: [] } });
    http.expectOne(url + '?sort=recent&page=1').flush({ data: [],
      summary: { total: 0, draft: 0, published: 0, archived: 0 }, pagination: { page: 1, total: 0, totalPages: 0 } });
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    page.querySelector<HTMLButtonElement>('.academic-hero .primary')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const title = page.querySelector<HTMLInputElement>('input[name="title"]')!;
    title.value = 'Edited draft title';
    title.dispatchEvent(new Event('input'));
    const tabs = page.querySelectorAll<HTMLButtonElement>('.builder-tabs button');
    tabs[1].click();
    fixture.detectChanges();
    expect(page.querySelector<HTMLElement>('#builder-panel-0')!.hidden).toBe(true);
    expect(page.querySelector<HTMLElement>('#builder-panel-1')!.hidden).toBe(false);
    tabs[0].click();
    fixture.detectChanges();
    expect(page.querySelector<HTMLInputElement>('input[name="title"]')!.value).toBe('Edited draft title');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    try {
      const back = page.querySelector<HTMLButtonElement>('.curriculum-builder header button')!;
      back.click();
      fixture.detectChanges();
      expect(confirm).toHaveBeenCalledOnce();
      expect(page.querySelector('.curriculum-builder')).not.toBeNull();
      confirm.mockReturnValue(true);
      back.click();
      fixture.detectChanges();
      expect(page.querySelector('.curriculum-builder')).toBeNull();
    } finally {
      confirm.mockRestore();
    }
    http.verify();
  });

  it('keeps the selected version between sections and gates publishing on server validation', async () => {
    const fixture = TestBed.createComponent(CurriculumManagement);
    const http = TestBed.inject(HttpTestingController);
    const url = API_BASE_URL + '/curricula';
    const row = { id: 3, course_id: 4, academic_year_id: 5, title: 'Computing Curriculum', course_name: 'Computing',
      academic_year: '2030', status: 'draft', version_number: 2, required_credits: 6, revision: 3 };
    http.expectOne(url + '/choices').flush({ data: { courses: [], years: [], semesters: [], sections: [], batches: [] } });
    http.expectOne(url + '?sort=recent&page=1').flush({ data: [row],
      summary: { total: 1, draft: 1, published: 0, archived: 0 }, pagination: { page: 1, total: 1, totalPages: 1 } });
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const tabs = page.querySelectorAll<HTMLButtonElement>('.curriculum-nav button');
    tabs[5].click();
    http.expectOne(url + '/3').flush({ data: { ...row, subjects: [], groups: [], prerequisites: [], distribution: [],
      history: [{ ...row, status: 'published', version_number: 1, id: 2, published_at: '2030-01-01T00:00:00Z' }] } });
    fixture.detectChanges();
    expect(page.querySelector('.version-history')?.textContent).toContain('Published');
    tabs[4].click();
    fixture.detectChanges();
    const publish = page.querySelector<HTMLButtonElement>('.review-actions .primary')!;
    const validate = page.querySelector<HTMLButtonElement>('.review-actions button')!;
    expect(publish.disabled).toBe(true);
    validate.click();
    http.expectOne(url + '/3/validation').flush({ data: { issues: ['Missing semester mappings'], distribution: [] } });
    fixture.detectChanges();
    expect(page.querySelector('.check-error')?.textContent).toContain('Missing semester mappings');
    expect(publish.disabled).toBe(true);
    validate.click();
    http.expectOne(url + '/3/validation').flush({ data: { issues: [], distribution: [] } });
    fixture.detectChanges();
    expect(publish.disabled).toBe(false);
    http.expectNone(url + '/3/publish');
    http.verify();
  });
});
