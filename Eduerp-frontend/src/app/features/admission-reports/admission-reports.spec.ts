import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AdmissionReports } from './admission-reports';

describe('AdmissionReports', () => {
  let component: AdmissionReports;
  let fixture: ComponentFixture<AdmissionReports>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AdmissionReports],
    }).compileComponents();

    fixture = TestBed.createComponent(AdmissionReports);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
