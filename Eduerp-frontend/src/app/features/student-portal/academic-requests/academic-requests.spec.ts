import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AcademicRequests } from './academic-requests';

describe('AcademicRequests', () => {
  let component: AcademicRequests;
  let fixture: ComponentFixture<AcademicRequests>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AcademicRequests],
    }).compileComponents();

    fixture = TestBed.createComponent(AcademicRequests);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
