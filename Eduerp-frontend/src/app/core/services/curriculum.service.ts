import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { EMPTY, expand, forkJoin, map, of, switchMap, toArray } from 'rxjs';
import { API_BASE_URL } from '../api-config';
import { AcademicChoices, AcademicPage, AcademicResponse } from '../models/academic-management.model';
import { CurriculumDetail, CurriculumDraft, CurriculumMapping, CurriculumRow, CurriculumSummary, CurriculumValidation } from '../models/curriculum.model';
import { CourseService } from './course.service';

const API_PAGE_SIZE = 10;

@Injectable({ providedIn: 'root' })
export class CurriculumService {
  private readonly http = inject(HttpClient);
  private readonly courses = inject(CourseService);
  private readonly url = API_BASE_URL + '/curricula';
  private readonly credentials = { withCredentials: true };

  choices() { return this.http.get<AcademicResponse<AcademicChoices>>(this.url + '/choices', this.credentials); }
  list(params: Record<string, string | number>) {
    return this.http.get<AcademicPage<CurriculumRow, CurriculumSummary>>(this.url, { ...this.credentials, params });
  }
  directory(filters: Record<string, string | number>, page: number, size: number, version: number | null) {
    const search = String(filters['search'] ?? '');
    if (!search) return this.directoryPage(filters, page, size, version, new Set<number>());
    const term = search.toLowerCase();
    const coursePage = (page: number) => this.courses.list({ search, page, limit: 50 });
    return coursePage(1).pipe(
      expand(response => response.pagination.page < response.pagination.totalPages
        ? coursePage(response.pagination.page + 1) : EMPTY),
      toArray(),
      switchMap(responses => {
        const codeMatches = responses.flatMap(response => response.data).filter(course =>
          course.code.toLowerCase().includes(term) && (!filters['course_id'] || course.id === filters['course_id']));
        return this.directoryPage(filters, page, size, version, new Set(codeMatches.map(course => course.id)));
      }),
    );
  }

  private directoryPage(filters: Record<string, string | number>, page: number, size: number,
    version: number | null, codeMatches: Set<number>) {
    const offset = (page - 1) * size;
    const { search, ...academicFilters } = filters;
    const query = codeMatches.size ? academicFilters : filters;
    const fetchPage = (apiPage: number) => this.list({ ...query, page: apiPage });
    if (version !== null || codeMatches.size) {
      const term = String(search ?? '').toLowerCase();
      return fetchPage(1).pipe(
        expand(response => response.pagination.page < response.pagination.totalPages
          ? fetchPage(response.pagination.page + 1) : EMPTY),
        toArray(),
        map(responses => {
          const matches = responses.flatMap(response => response.data).filter(row =>
            (version === null || row.version_number === version) &&
            (!codeMatches.size || codeMatches.has(row.course_id) ||
              row.title.toLowerCase().includes(term) || row.course_name.toLowerCase().includes(term)));
          const summary = { total: matches.length, draft: 0, published: 0, archived: 0 };
          for (const row of matches) summary[row.status]++;
          return { rows: matches.slice(offset, offset + size), summary, total: matches.length };
        }),
      );
    }
    const firstPage = Math.floor(offset / API_PAGE_SIZE) + 1;
    const lastPage = Math.ceil((offset + size) / API_PAGE_SIZE);
    return fetchPage(firstPage).pipe(switchMap(first => {
      const remaining = Math.max(0, Math.min(lastPage, first.pagination.totalPages) - firstPage);
      const requests = Array.from({ length: remaining }, (_, index) => fetchPage(firstPage + index + 1));
      return (requests.length ? forkJoin(requests) : of([])).pipe(map(rest => {
        const start = offset % API_PAGE_SIZE;
        return {
          rows: [first, ...rest].flatMap(response => response.data).slice(start, start + size),
          summary: first.summary,
          total: first.pagination.total,
        };
      }));
    }));
  }
  get(id: number) { return this.http.get<AcademicResponse<CurriculumDetail>>(this.url + '/' + id, this.credentials); }
  mappings(course: number) {
    return this.http.get<AcademicResponse<CurriculumMapping[]>>(this.url + '/mappings', { ...this.credentials, params: { course_id: course } });
  }
  validate(id: number) {
    return this.http.get<AcademicResponse<CurriculumValidation>>(this.url + '/' + id + '/validation', this.credentials);
  }
  save(id: number | null, input: CurriculumDraft) {
    return id ? this.http.put<AcademicResponse<CurriculumDetail>>(this.url + '/' + id, input, this.credentials)
      : this.http.post<AcademicResponse<CurriculumDetail>>(this.url, input, this.credentials);
  }
  transition(id: number, revision: number, action: 'publish' | 'archive' | 'restore') {
    return this.http.post(this.url + '/' + id + '/' + action, { revision }, this.credentials);
  }
}
