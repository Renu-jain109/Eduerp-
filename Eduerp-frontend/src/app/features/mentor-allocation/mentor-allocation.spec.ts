import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MentorAllocation } from './mentor-allocation';

describe('MentorAllocation', () => {
  let component: MentorAllocation;
  let fixture: ComponentFixture<MentorAllocation>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MentorAllocation]
    }).compileComponents();

    fixture = TestBed.createComponent(MentorAllocation);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
