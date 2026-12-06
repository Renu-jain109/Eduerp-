import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AcademicYears } from '../features/academic-years/academic-years';
import { Departments } from '../features/departments/departments';
import { Courses } from '../features/courses/courses';
import { Semesters } from '../features/semesters/semesters';
import { SectionsBatches } from '../features/sections-batches/sections-batches';
import { Subjects } from '../features/subjects/subjects';

describe('Admin record editors', () => {
  const editors = [
    { name: 'Academic Years', component: AcademicYears, kind: 'year' },
    { name: 'Departments', component: Departments, kind: 'standard' },
    { name: 'Courses & Programs', component: Courses, kind: 'standard' },
    { name: 'Semesters', component: Semesters, kind: 'standard' },
    { name: 'Sections', component: SectionsBatches, kind: 'sections' },
    { name: 'Batches', component: SectionsBatches, kind: 'batches' },
    { name: 'Subjects', component: Subjects, kind: 'standard' },
  ] as const;

  for (const editor of editors) {
    for (const mode of ['add', 'edit'] as const) {
      it(`renders the shared controls for ${editor.name} in ${mode} mode`, async () => {
        await TestBed.configureTestingModule({
          imports: [editor.component],
          providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
        }).compileComponents();
        const fixture = TestBed.createComponent(editor.component as Type<any>);
        const component = fixture.componentInstance as any;
        component.ngOnInit = () => {};
        if (editor.kind === 'year') {
          component.editing.set(mode === 'edit' ? { id: 1, name: '2026-2027' } : null);
        } else {
          component.mode.set(mode);
          if (editor.kind === 'sections' || editor.kind === 'batches') {
            component.recordTab.set(editor.kind);
          }
        }
        fixture.detectChanges();
        const dialog = fixture.nativeElement.querySelector('dialog.erp-record-editor') as HTMLDialogElement;
        expect(dialog).toBeTruthy();
        expect(dialog.querySelector('.erp-editor-title-icon')).toBeTruthy();
        const controls = [...dialog.querySelectorAll('form input:not([type="checkbox"]), form select, form textarea')];
        expect(controls.length).toBeGreaterThan(0);
        for (const control of controls) expect(control.closest('.erp-input-shell')).toBeTruthy();
        expect(dialog.querySelector('form button[type="submit"] .material-symbols-outlined')).toBeTruthy();
        fixture.destroy();
      });
    }
  }
});
