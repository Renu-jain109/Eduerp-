import { Component, inject, signal, effect, DestroyRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { StudentPortalService, AcademicCalendarResponse } from '../../../core/services/student-portal.service';
import { AcademicCalendarEventDto, AcademicCalendarService } from '../../../core/services/academic-calendar.service';

interface CalendarState {
  loading: boolean;
  error: string | null;
  calendar: AcademicCalendarResponse['data'] | null;
}

@Component({
  selector: 'app-academic-calendar',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './academic-calendar.html',
  styleUrl: './academic-calendar.css'
})
export class AcademicCalendar {
  private readonly portalService = inject(StudentPortalService);
  private readonly calendarService = inject(AcademicCalendarService);
  private readonly destroyRef = inject(DestroyRef);

  readonly events = signal<AcademicCalendarEventDto[]>([]);

  readonly state = signal<CalendarState>({
    loading: true,
    error: null,
    calendar: null
  });

  constructor() {
    effect(() => {
      this.loadCalendar();
    }, { allowSignalWrites: true });
  }

  private loadCalendar(): void {
    const state = this.state();
    if (state.loading) {
      this.portalService.getAcademicCalendar()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (res) => {
            this.state.set({
              loading: false,
              error: null,
              calendar: res.data
            });
            this.calendarService.studentFeed()
              .pipe(takeUntilDestroyed(this.destroyRef))
              .subscribe({ next: ev => this.events.set(ev.data || []), error: () => this.events.set([]) });
          },
          error: (err) => {
            console.error('Failed to load calendar:', err);
            this.state.set({
              loading: false,
              error: 'Failed to load academic calendar. Please try again.',
              calendar: null
            });
          }
        });
    }
  }

  retry(): void {
    this.state.set({
      loading: true,
      error: null,
      calendar: null
    });
  }

  formatDate(dateStr: string): string {
    if (!dateStr) return 'TBA';
    return new Date(dateStr).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  }

  getDaysDifference(dateStr: string): number {
    if (!dateStr) return 0;
    const date = new Date(dateStr);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    date.setHours(0, 0, 0, 0);
    return Math.ceil((date.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  }

  getStatusText(dateStr: string | null): string {
    if (!dateStr) return 'Date TBA';
    const diff = this.getDaysDifference(dateStr);
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Tomorrow';
    if (diff > 1) return `In ${diff} days`;
    return `${Math.abs(diff)} days ago`;
  }

  getStatusClass(dateStr: string | null): string {
    if (!dateStr) return 'pending';
    const diff = this.getDaysDifference(dateStr);
    if (diff === 0) return 'today';
    if (diff > 0) return 'upcoming';
    return 'past';
  }

  getMonthDays(year: number, month: number): (number | null)[] {
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const startDate = new Date(firstDay);
    startDate.setDate(startDate.getDate() - firstDay.getDay());

    const days: (number | null)[] = [];
    let current = new Date(startDate);

    while (current.getMonth() !== month || days.length < 35) {
      days.push(current.getMonth() === month ? current.getDate() : null);
      current.setDate(current.getDate() + 1);
    }

    return days;
  }

  getMonthName(month: number): string {
    return new Date(2024, month).toLocaleDateString('en-US', { month: 'long' });
  }
}