import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MyFees } from './my-fees';

describe('MyFees', () => {
  let component: MyFees;
  let fixture: ComponentFixture<MyFees>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MyFees],
    }).compileComponents();

    fixture = TestBed.createComponent(MyFees);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
