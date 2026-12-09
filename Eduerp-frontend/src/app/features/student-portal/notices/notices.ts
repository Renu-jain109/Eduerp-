import { Component, inject, signal } from '@angular/core';
import { NoticeService } from '../../../core/services/notice.service';
import { Notice } from '../../../core/models/notice.model';

@Component({
  imports: [],
  selector: 'app-notices',
  styleUrl: './notices.css',
  templateUrl: './notices.html',
})
export class Notices {
  private readonly service = inject(NoticeService);
  readonly notices = signal<(Notice & { read_at: string | null })[]>([]);
  readonly error = signal('');
  readonly loading = signal(true);
  readonly readTracking = signal(false);
  constructor() { this.load(); }
  load(): void {
    this.loading.set(true);
    this.service.feed().subscribe({
      next: response => { this.notices.set(response.data); this.readTracking.set(response.read_tracking); this.loading.set(false); },
      error: () => { this.error.set('Could not load notices.'); this.loading.set(false); },
    });
  }
  markRead(id: number): void {
    this.service.markRead(id).subscribe({ next: () => this.load(), error: () => this.error.set('Could not mark this notice as read.') });
  }
}
