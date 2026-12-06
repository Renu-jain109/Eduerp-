import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MentoringGuidance } from './mentoring-guidance';

describe('MentoringGuidance', () => {
  let component: MentoringGuidance;
  let fixture: ComponentFixture<MentoringGuidance>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MentoringGuidance],
    }).compileComponents();

    fixture = TestBed.createComponent(MentoringGuidance);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
