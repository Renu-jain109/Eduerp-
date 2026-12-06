import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ResultsGrades } from './results-grades';

describe('ResultsGrades', () => {
  let component: ResultsGrades;
  let fixture: ComponentFixture<ResultsGrades>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ResultsGrades],
    }).compileComponents();

    fixture = TestBed.createComponent(ResultsGrades);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
