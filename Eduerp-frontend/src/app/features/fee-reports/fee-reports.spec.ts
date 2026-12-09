import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FeeReports } from './fee-reports';

describe('FeeReports', () => {
  let component: FeeReports;
  let fixture: ComponentFixture<FeeReports>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FeeReports]
    }).compileComponents();

    fixture = TestBed.createComponent(FeeReports);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
