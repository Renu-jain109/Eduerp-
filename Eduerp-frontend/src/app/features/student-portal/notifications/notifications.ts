import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { API_BASE_URL } from '../../../core/api-config';
import { NoticeService } from '../../../core/services/notice.service';
import { Notice } from '../../../core/models/notice.model';

interface StudentNotification {
  type: 'admission' | 'activation';
  occurred_at: string;
}

@Component({
  imports: [DatePipe],
  selector: 'app-notifications',
  styleUrl: './notifications.css',
  templateUrl: './notifications.html',
})
export class Notifications {
  readonly events = signal<StudentNotification[] | null>(null);
  readonly failed = signal(false);
  readonly announcements = signal<(Notice & { read_at: string | null })[]>([]);
  readonly announcementError = signal(false);
  readonly announcementReadTracking = signal(false);
  constructor() {
    inject(HttpClient).get<{ data: StudentNotification[] }>(API_BASE_URL + '/student-portal/notifications', { withCredentials: true })
      .pipe(takeUntilDestroyed()).subscribe({
        next: response => this.events.set(response.data),
        error: () => this.failed.set(true),
      });
    inject(NoticeService).feed().pipe(takeUntilDestroyed()).subscribe({
      next: response => { this.announcements.set(response.data); this.announcementReadTracking.set(response.read_tracking); },
      error: () => this.announcementError.set(true),
    });
  }
}
