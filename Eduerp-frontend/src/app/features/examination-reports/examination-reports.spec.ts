import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ExaminationReports } from './examination-reports';

describe('ExaminationReports', () => {
  let component: ExaminationReports;
  let fixture: ComponentFixture<ExaminationReports>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ExaminationReports]
    }).compileComponents();

    fixture = TestBed.createComponent(ExaminationReports);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
