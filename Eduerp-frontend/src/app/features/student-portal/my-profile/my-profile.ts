import { Component, inject, signal, effect, DestroyRef, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../../../core/services/auth.service';
import { StudentService } from '../../../core/services/student.service';
import { Student } from '../../../core/models/student.model';

interface ProfileState {
  loading: boolean;
  error: string | null;
  student: Student | null;
}

@Component({
  selector: 'app-my-profile',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './my-profile.html',
  styleUrl: './my-profile.css'
})
export class MyProfile {
  private readonly auth = inject(AuthService);
  private readonly studentService = inject(StudentService);
  private readonly destroyRef = inject(DestroyRef);

  readonly state = signal<ProfileState>({
    loading: true,
    error: null,
    student: null
  });

  readonly initials = computed(() => {
    const name = this.auth.user()?.name || '';
    return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0].toUpperCase()).join('');
  });

  constructor() {
    effect(() => {
      this.loadProfile();
    }, { allowSignalWrites: true });
  }

  private loadProfile(): void {
    const state = this.state();
    if (state.loading) {
      this.studentService.getMyProfile()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (res) => {
            this.state.set({
              loading: false,
              error: null,
              student: res.data
            });
          },
          error: (err) => {
            console.error('Failed to load profile:', err);
            this.state.set({
              loading: false,
              error: 'Failed to load profile information. Please try again.',
              student: null
            });
          }
        });
    }
  }

  retry(): void {
    this.state.set({ loading: true, error: null, student: null });
  }

  formatDate(dateStr: string | undefined): string {
    if (!dateStr) return 'N/A';
    return new Date(dateStr).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  }

  formatStatus(status: string | undefined): string {
    if (!status) return 'N/A';
    return status.charAt(0).toUpperCase() + status.slice(1);
  }
}
