import { ComponentFixture, TestBed } from '@angular/core/testing';
import { StudyMaterials } from './study-materials';

describe('StudyMaterials', () => {
  let component: StudyMaterials;
  let fixture: ComponentFixture<StudyMaterials>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StudyMaterials],
    }).compileComponents();

    fixture = TestBed.createComponent(StudyMaterials);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
