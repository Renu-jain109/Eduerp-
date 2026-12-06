import { ComponentFixture, TestBed } from '@angular/core/testing';
import { InternalAssessments } from './internal-assessments';

describe('InternalAssessments', () => {
  let component: InternalAssessments;
  let fixture: ComponentFixture<InternalAssessments>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [InternalAssessments],
    }).compileComponents();

    fixture = TestBed.createComponent(InternalAssessments);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
