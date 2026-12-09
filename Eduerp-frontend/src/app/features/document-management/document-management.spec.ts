import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DocumentManagement } from './document-management';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';

describe('DocumentManagement', () => {
  let component: DocumentManagement;
  let fixture: ComponentFixture<DocumentManagement>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DocumentManagement],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(DocumentManagement);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
