import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MySubjects } from './my-subjects';

describe('MySubjects', () => {
  beforeEach(() => TestBed.configureTestingModule({
    imports: [MySubjects],
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  }));

  it('renders subject cards with live attendance and honest empty values', () => {
    const fixture = TestBed.createComponent(MySubjects);
    const http = TestBed.inject(HttpTestingController);
    const page: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();
    expect(page.querySelector('.loading-container')).toBeTruthy();

    http.match(req => req.url.includes('/students/me') || req.url.includes('profile')).forEach(r => r.flush({ data: { academic_year_name: '2026-27', semester_name: 'Sem-1' } }));
    http.match(req => req.url.includes('my-subjects')).forEach(r => r.flush({ success: true, data: { subjects: [
      { id: 1, code: 'SUB-1', name: 'Subject One', subject_type: 'theory', credits: 3, course_subject_id: 1, is_elective: false, faculty_name: 'Faculty One' },
      { id: 2, code: 'SUB-2', name: 'Subject Two', subject_type: 'theory', credits: 3, course_subject_id: 2, is_elective: false, faculty_name: null },
    ] } }));
    http.match(req => req.url.endsWith('/dashboard/student/attendance')).forEach(r => r.flush({ data: { subjects: [], records: [
      { semester_id: 1, semester_name: 'Sem-1', subject_id: 1, subject_code: 'SUB-1', subject_name: 'Subject One', present: '3', absent: '1', late: '0', excused: '0' },
    ] } }));
    http.match(req => req.url.endsWith('/attendance/policy')).forEach(r => r.flush({ data: { minimumPercentage: 75 } }));
    http.match(req => req.url.endsWith('/timetable')).forEach(r => r.flush({ success: true, data: [] }));
    fixture.detectChanges();

    expect(page.querySelector('.loading-container')).toBeNull();
    expect(page.querySelectorAll('.subject-card').length).toBe(2);
    const rings = page.querySelectorAll('.ring');
    expect(rings[0].textContent).toContain('75%');
    expect(rings[0].classList.contains('low')).toBe(false);
    expect(rings[1].textContent).toContain('—');
    expect(page.textContent).toContain('Next class: Not scheduled');
    expect(page.textContent).toContain('Learning progress: Not available');
    http.match(() => true);
  });
});
