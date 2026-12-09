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
