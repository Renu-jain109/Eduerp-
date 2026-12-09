import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MyDocuments } from './my-documents';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';

describe('MyDocuments', () => {
  let component: MyDocuments;
  let fixture: ComponentFixture<MyDocuments>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MyDocuments],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(MyDocuments);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
