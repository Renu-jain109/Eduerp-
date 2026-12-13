import { ComponentFixture, TestBed } from '@angular/core/testing';
import { StudyMaterials } from './study-materials';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

describe('StudyMaterials', () => {
  let component: StudyMaterials;
  let fixture: ComponentFixture<StudyMaterials>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StudyMaterials],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(StudyMaterials);
    component = fixture.componentInstance;
    TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/study-materials/student')).flush({success:true,data:[]});
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
