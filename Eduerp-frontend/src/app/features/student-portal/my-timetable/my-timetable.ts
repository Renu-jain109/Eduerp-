import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { TimetableEntry, TimetableService } from '../../../core/services/timetable.service';

@Component({ imports: [DatePipe], selector: 'app-my-timetable', styleUrl: './my-timetable.css', templateUrl: './my-timetable.html' })
export class MyTimetable {
  private readonly api = inject(TimetableService);
  readonly week = signal(this.monday(new Date()));
  readonly entries = signal<TimetableEntry[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  private request = 0;

  constructor() { this.load(); }

  private monday(date: Date): Date {
    const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    day.setDate(day.getDate() - (day.getDay() + 6) % 7);
    return day;
  }

  private iso(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  day(index: number): Date {
    const date = new Date(this.week());
    date.setDate(date.getDate() + index);
    return date;
  }

  sessions(index: number): TimetableEntry[] {
    const date = this.iso(this.day(index));
    return this.entries().filter(entry => entry.weekday === index + 1 &&
      (!entry.effective_from || entry.effective_from <= date) && (!entry.effective_to || entry.effective_to >= date));
  }

  move(weeks: number): void {
    this.week.set(this.day(weeks * 7));
    this.load();
  }

  load(): void {
    const request = ++this.request;
    this.loading.set(true);
    this.error.set('');
    this.api.list({ week_start: this.iso(this.week()), week_end: this.iso(this.day(6)) }).subscribe({
      next: response => { if (request === this.request) { this.entries.set(response.data); this.loading.set(false); } },
      error: () => { if (request === this.request) { this.entries.set([]); this.error.set('Unable to load your timetable.'); this.loading.set(false); } },
    });
  }
}
