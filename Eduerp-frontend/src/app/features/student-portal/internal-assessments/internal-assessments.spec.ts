import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { InternalAssessments } from './internal-assessments';

describe('Student Internal Assessments', () => {
  it('distinguishes an identity error from an empty release and retries the same student endpoint', () => {
    TestBed.configureTestingModule({
      imports: [InternalAssessments],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(InternalAssessments);
    const component = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    expect(component.loadingScores()).toBe(true);
    http.expectOne(req => req.url.endsWith('/my-program')).flush({ success: true, data: null });
    const isMyScores = (req: { url: string }) => req.url.endsWith('/internal-assessments/scores/me');
    http.expectOne(isMyScores).flush({ message: 'Student ID is required.' }, { status: 400, statusText: 'Bad Request' });
    expect(component.scoresError()).toContain('signed-in account');
    expect(component.scores()).toEqual([]);
    component.loadScores();
    http.expectOne(isMyScores).flush({ success: true, data: [] });
    expect(component.scoresError()).toBe('');
    expect(component.scores()).toEqual([]);
    expect(component.loadingScores()).toBe(false);

    component.loadScores();
    const released = [{
      studentId: 7, academicYearId: 2, subjectAllocationId: 3,
      academicYearName: '2026-27', subjectName: 'Mathematics', subjectCode: 'MATH',
      totalWeightedScore: 0, maxPossibleScore: 20,
      componentBreakdown: [{
        componentId: 4, componentName: 'Quiz', marksObtained: '0.00', maxMarks: '10.00', weightage: '20.00',
      }],
    }];
    http.expectOne(isMyScores).flush({ success: true, data: released });
    expect(component.scores()).toEqual(released);
    http.verify();
  });
});

describe('Student Internal Assessments page layout', () => {
  const setup = (scores: unknown[] | 'error') => {
    TestBed.configureTestingModule({ imports: [InternalAssessments], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(InternalAssessments);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/my-program')).flush({ success: true, data: null });
    const req = http.expectOne(r => r.url.endsWith('/internal-assessments/scores/me'));
    if (scores === 'error') req.flush({ message: 'x' }, { status: 500, statusText: 'err' }); else req.flush({ success: true, data: scores });
    fixture.detectChanges();
    return { fixture, text: () => (fixture.nativeElement as HTMLElement).textContent ?? '' };
  };
  const rel = (o: object = {}) => ({ studentId: 1, academicYearId: 2, subjectAllocationId: 3, academicYearName: '2026-27', subjectName: 'Physics', subjectCode: 'PHY',
    totalWeightedScore: 30, maxPossibleScore: 50, componentBreakdown: [
      { componentId: 1, componentName: 'Quiz', marksObtained: '8.00', maxMarks: '10.00', weightage: '20.00' },
      { componentId: 2, componentName: 'Midterm', marksObtained: null, maxMarks: '30.00', weightage: '30.00' }], ...o });

  it('keeps the hero, tabs, search, semester and panels visible with no released marks', () => {
    const { text } = setup([]);
    for (const t of ['Internal Assessments', 'Assessment Overview', 'Subject Breakdown', 'Assessment Schedule', 'Feedback', 'Subject-wise assessments', 'Assessment breakdown', 'Upcoming assessments', 'Recently published feedback', 'No internal assessment marks released yet']) expect(text()).toContain(t);
  });

  it('shows an error, not the empty state, when scores fail to load', () => {
    const { text } = setup('error');
    expect(text()).toContain('could not be loaded');
    expect(text()).not.toContain('No internal assessment marks released yet');
  });

  it('renders real components, marks awaiting results and computes weighted scores', () => {
    const { fixture, text } = setup([rel()]);
    const c = fixture.componentInstance.cards()[0];
    expect(c.awaiting).toBe(true);
    expect(c.comps[0].weighted).toBeCloseTo(16);
    expect(c.comps[1].weighted).toBeNull();
    expect(text()).toContain('Physics');
    expect(text()).toContain('Awaiting result');
    fixture.componentInstance.search.set('zzz'); fixture.detectChanges();
    expect(text()).toContain('No subjects match your search');
  });
});
