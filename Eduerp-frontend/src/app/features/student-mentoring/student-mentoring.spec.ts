import { ComponentFixture, TestBed } from '@angular/core/testing';
import { StudentMentoring } from './student-mentoring';

describe('StudentMentoring', () => {
  let component: StudentMentoring;
  let fixture: ComponentFixture<StudentMentoring>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StudentMentoring]
    }).compileComponents();

    fixture = TestBed.createComponent(StudentMentoring);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
