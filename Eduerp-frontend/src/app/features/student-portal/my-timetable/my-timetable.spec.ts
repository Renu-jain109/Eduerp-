import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MyTimetable } from './my-timetable';

describe('MyTimetable', () => {
  let component: MyTimetable;
  let fixture: ComponentFixture<MyTimetable>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MyTimetable],
    }).compileComponents();

    fixture = TestBed.createComponent(MyTimetable);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
