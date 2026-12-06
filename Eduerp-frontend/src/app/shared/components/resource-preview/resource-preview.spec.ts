import { TestBed } from '@angular/core/testing';
import { ResourcePreview } from './resource-preview';

describe('ResourcePreview', () => {
  it('displays unavailable data and validates preview fields', () => {
    TestBed.configureTestingModule({ imports: [ResourcePreview] });
    const fixture = TestBed.createComponent(ResourcePreview);
    fixture.componentRef.setInput('config', { title: 'Example', description: 'Description', action: 'Create', columns: ['Name'], fields: [{ label: 'Start Date', type: 'date' }, { label: 'End Date', type: 'date' }, { label: 'Email', type: 'email' }] });
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.form().patchValue({ 'Start Date': '2027-01-02', 'End Date': '2027-01-01', Email: 'invalid' });
    expect(component.invalidDateRange).toBe(true);
    expect(component.form().controls['Email'].invalid).toBe(true);
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Data unavailable');
    expect(element.querySelector('.dialog-actions button:disabled')).toBeTruthy();
  });
  it('rejects passing marks above maximum marks', () => {
    TestBed.configureTestingModule({ imports: [ResourcePreview] });
    const fixture = TestBed.createComponent(ResourcePreview);
    fixture.componentRef.setInput('config', { title: 'Examinations', description: '', action: 'Create', columns: [], fields: [{ label: 'Maximum Marks', type: 'number' }, { label: 'Passing Marks', type: 'number' }] });
    fixture.detectChanges();
    fixture.componentInstance.form().patchValue({ 'Maximum Marks': '50', 'Passing Marks': '51' });
    expect(fixture.componentInstance.invalidMarksRange).toBe(true);
    fixture.componentInstance.form().patchValue({ 'Passing Marks': '25' });
    expect(fixture.componentInstance.invalidMarksRange).toBe(false);
  });
  it('validates required text and configured positive numbers without requiring an optional description', () => {
    TestBed.configureTestingModule({ imports: [ResourcePreview] });
    const fixture = TestBed.createComponent(ResourcePreview);
    fixture.componentRef.setInput('config', { title: 'Programs', description: '', action: 'Create', columns: [], fields: [{ label: 'Name' }, { label: 'Total Semesters', type: 'number', min: 1 }, { label: 'Description', type: 'textarea', required: false }] });
    fixture.detectChanges();
    const form = fixture.componentInstance.form();
    form.patchValue({ Name: '   ', 'Total Semesters': '0', Description: '' });
    expect(form.controls['Name'].invalid).toBe(true);
    expect(form.controls['Total Semesters'].invalid).toBe(true);
    expect(form.controls['Description'].valid).toBe(true);
    form.patchValue({ Name: 'Program', 'Total Semesters': '2' });
    expect(form.valid).toBe(true);
  });
  it('switches independent sections and validates the active form controls', () => {
    TestBed.configureTestingModule({ imports: [ResourcePreview] });
    const fixture = TestBed.createComponent(ResourcePreview);
    fixture.componentRef.setInput('config', {
      title: 'Sections & Batches', description: '', action: 'Create', columns: [], fields: [],
      summary: ['Batches', 'Sections'], tabs: ['Batches', 'Sections'],
      tabViews: [
        { fields: [{ label: 'Batch Name' }], columns: ['Batch'] },
        { fields: [{ label: 'Section Name' }], columns: ['Section'] }
      ]
    });
    fixture.detectChanges();
    const component = fixture.componentInstance;
    expect(fixture.nativeElement.textContent).toContain('Batches');
    expect(component.columns()).toEqual(['Batch']);
    component.activeTab.set(1); fixture.detectChanges();
    expect(component.columns()).toEqual(['Section']);
    component.validateForm();
    expect(component.form().controls['Section Name'].touched).toBe(true);
    expect(component.form().controls['Section Name'].invalid).toBe(true);
  });
});
