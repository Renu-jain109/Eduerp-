import { Component, input, output } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { FacultyRoster, RosterTimetableEntry } from '../../core/models/faculty-detail.model';

/** Read-only teaching roster for the Faculty detail dialog. `view="allocations"` shows only the assigned classes. */
@Component({
  selector: 'app-faculty-roster-panel',
  imports: [DatePipe, DecimalPipe],
  styleUrl: './faculty-detail-panels.css',
  templateUrl: './faculty-roster-panel.html',
})
export class FacultyRosterPanel {
  readonly view = input<'roster' | 'allocations'>('roster');
  readonly state = input<FacultyRoster | null>(null);
  readonly loading = input(false);
  readonly error = input('');
  readonly retry = output<void>();

  readonly typeLabels: Record<string, string> = { academic: 'Academic', administrative: 'Administrative', institutional: 'Institutional' };
  readonly statusLabels: Record<string, string> = { active: 'Active', completed: 'Completed', overdue: 'Overdue', cancelled: 'Cancelled', pending: 'Pending', ended: 'Ended', scheduled: 'Scheduled' };

  entriesFor(r: FacultyRoster, weekday: number): RosterTimetableEntry[] {
    return r.timetable.data.filter((e) => e.weekday === weekday);
  }
  group(a: { section_name: string; batch_name: string | null }): string {
    return a.batch_name ? `${a.section_name} · ${a.batch_name}` : a.section_name;
  }
}
