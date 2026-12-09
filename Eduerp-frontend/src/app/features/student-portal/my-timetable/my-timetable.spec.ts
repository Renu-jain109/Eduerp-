import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MyTimetable } from './my-timetable';
import { TimetableService } from '../../../core/services/timetable.service';
import { of } from 'rxjs';

describe('MyTimetable', () => {
  let component: MyTimetable;
  let fixture: ComponentFixture<MyTimetable>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MyTimetable],
      providers: [{ provide: TimetableService, useValue: { list: () => of({ success: true, data: [] }) } }],
    }).compileComponents();

    fixture = TestBed.createComponent(MyTimetable);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
