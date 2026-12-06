import { Component, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';

@Component({
  imports: [ReactiveFormsModule, RouterLink],
  selector: 'app-admin-login',
  styleUrl: './admin-login.css',
  templateUrl: './admin-login.html',
})
export class AdminLogin {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly form = this.fb.nonNullable.group({ identifier: ['', [Validators.required, Validators.pattern(/\S/)]], password: ['', Validators.required] });
  readonly showPassword = signal(false);
  readonly loading = signal(false);
  readonly message = signal('');

  signIn(): void {
    if (this.loading()) return;
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    const { identifier, password } = this.form.getRawValue();
    this.loading.set(true);
    this.message.set('');
    this.auth.login('admin', identifier.trim(), password).subscribe({
      next: () => { this.loading.set(false); void this.router.navigate(['/admin/dashboard']); },
      error: (error: HttpErrorResponse) => {
        this.loading.set(false);
        if (error.status === 429) {
          const seconds = Number(error.headers.get('Retry-After'));
          this.message.set(seconds > 0 ? `Too many attempts. Try again in about ${Math.ceil(seconds / 60)} minute(s).` : 'Too many attempts. Please wait before trying again.');
        } else if (error.status === 401) this.message.set('Invalid credentials or account unavailable.');
        else if (error.status === 0) this.message.set('Cannot reach the server. Please try again.');
        else this.message.set('Unable to sign in. Please try again later.');
      }
    });
  }
}
