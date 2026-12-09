import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FacultyReports } from './faculty-reports';

describe('FacultyReports', () => {
  let component: FacultyReports;
  let fixture: ComponentFixture<FacultyReports>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FacultyReports]
    }).compileComponents();

    fixture = TestBed.createComponent(FacultyReports);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
