import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Examinations } from './examinations';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';

describe('Examinations', () => {
  let component: Examinations;
  let fixture: ComponentFixture<Examinations>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Examinations],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(Examinations);
    component = fixture.componentInstance;
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.match(() => true).forEach(request => {
      const summary = request.request.url.endsWith('/summary');
      request.flush(summary ? { success: true, data: { total: 0, scheduled: 0, completed: 0 } } : { success: true, data: [], pagination: {page:1,total:0,totalPages:0} });
    });
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
  it('loads empty results and the examination summary', () => {
    expect(component.records()).toEqual([]);
    expect(component.summary()?.total).toBe(0);
  });
  it('filters the directory when summary cards are selected and switches views', () => {
    const http = TestBed.inject(HttpTestingController);
    const buttons = fixture.nativeElement.querySelectorAll('.summary-card') as NodeListOf<HTMLButtonElement>;
    for (const [index, status] of [[1, 'scheduled'], [4, 'completed'], [0, '']] as const) {
      buttons[index].click();
      const request = http.expectOne(r => r.url.endsWith('/examinations'));
      expect(request.request.params.get('status') || '').toBe(status);
      request.flush({ data: [], pagination: { page: 1, total: 0, totalPages: 0 } });
      http.expectOne(r => r.url.endsWith('/examinations/summary')).flush({ data: { total: 0, scheduled: 0, completed: 0 } });
      fixture.detectChanges();
      expect(buttons[index].getAttribute('aria-pressed')).toBe('true');
    }
    const views = fixture.nativeElement.querySelectorAll('.view-switch button') as NodeListOf<HTMLButtonElement>;
    views[1].click();
    expect(component.view()).toBe('grid');
    views[2].click();
    expect(component.view()).toBe('schedule');
    http.verify();
  });
  it('creates a draft, adds and edits a schedule, and publishes using the saved ID', () => {
    const http = TestBed.inject(HttpTestingController);
    const dialog = fixture.nativeElement.querySelector('.exam-editor') as HTMLDialogElement;
    dialog.showModal = vi.fn(); dialog.close = vi.fn();
    component.open(dialog);
    component.form.patchValue({ title: 'Final', code: 'FIN-1', course_id: '1', semester_id: '2', academic_year_id: '3', exam_type: 'end_semester' });
    component.continueSetup();
    const create = http.expectOne(r => r.url.endsWith('/examinations') && r.method === 'POST');
    expect(create.request.body.status).toBe('draft');
    expect(create.request.body.schedules).toEqual([]);
    create.flush({ data: { id: 42, status: 'draft', schedules: [] } });
    expect(component.editing()).toBe(42);
    expect(component.step()).toBe(2);
    http.expectOne(r => r.url.endsWith('/eligible-mappings')).flush({ data: [{ id: 5, name: 'Subject' }], pagination: { page: 1, totalPages: 1 } });
    component.scheduleForm.patchValue({ course_subject_id: '5', exam_date: '2026-05-01', start_time: '09:00', end_time: '10:00', max_marks: 100, passing_marks: 40 });
    component.addSchedule();
    expect(component.schedules.length).toBe(1);
    component.scheduleForm.patchValue({ course_subject_id: '5', exam_date: '2026-05-02', start_time: '09:00', end_time: '10:00' });
    component.addSchedule();
    expect(component.formError()).toContain('already scheduled');
    component.editSchedule(0);
    component.scheduleForm.patchValue({ room: 'Hall 1' });
    component.addSchedule();
    expect(component.schedules.at(0).controls.room.value).toBe('Hall 1');
    component.step.set(1); expect(component.form.controls.title.value).toBe('Final'); component.step.set(2);
    component.saveSchedule(dialog, true);
    const publish = http.expectOne(r => r.url.endsWith('/examinations/42') && r.method === 'PUT');
    expect(publish.request.body.status).toBe('scheduled');
    expect(publish.request.body.schedules[0].room).toBe('Hall 1');
    publish.flush({ data: { id: 42, status: 'scheduled', schedules: [{ id: 9, course_subject_id: 5 }] } });
    expect(dialog.close).toHaveBeenCalled();
    http.match(() => true).forEach(request => request.flush(request.request.url.endsWith('/summary') ? { data: { total: 1, scheduled: 1, completed: 0 } } : { data: [], pagination: { page: 1, total: 0, totalPages: 0 } }));
    http.verify();
  });
  it('prevents publication without subjects and invalid schedule times or marks', () => {
    const dialog = fixture.nativeElement.querySelector('.exam-editor') as HTMLDialogElement;
    component.saveSchedule(dialog, true);
    expect(component.formError()).toContain('at least one subject');
    component.scheduleForm.patchValue({ course_subject_id: '5', exam_date: '2026-05-01', start_time: '10:00', end_time: '09:00', max_marks: 50, passing_marks: 60 });
    component.addSchedule();
    expect(component.schedules.length).toBe(0);
    expect(component.formError()).toContain('times and marks');
  });
  it('replaces every Coming Soon placeholder with a tab workspace', () => {
    const http = TestBed.inject(HttpTestingController);
    const tags: Record<string, string> = { 'schedule-tab': 'app-exam-schedule-tab', 'question-papers': 'app-exam-question-papers-tab', eligibility: 'app-exam-eligibility-tab', 'admit-cards': 'app-exam-admit-cards-tab', reports: 'app-exam-reports-tab', 'audit-log': 'app-exam-audit-log-tab' };
    for (const [id, tag] of Object.entries(tags)) {
      component.activeTab.set(id);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector(tag)).not.toBeNull();
      expect(fixture.nativeElement.textContent).not.toContain('Coming Soon');
      http.match(() => true).forEach(r => r.flush(r.request.url.endsWith('/filters') ? { data: { actions: [] } } : { data: [], pagination: { page: 1, total: 0, totalPages: 0 } }));
    }
  });
});