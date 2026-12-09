import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FacultyResponsibilities } from './faculty-responsibilities';

describe('FacultyResponsibilities', () => {
  let component: FacultyResponsibilities;
  let fixture: ComponentFixture<FacultyResponsibilities>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FacultyResponsibilities]
    }).compileComponents();

    fixture = TestBed.createComponent(FacultyResponsibilities);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
