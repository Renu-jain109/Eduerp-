import { Component, signal, inject, computed, OnInit } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '../../../core/services/auth.service';

function passwordBytes(control: AbstractControl): ValidationErrors | null { return new TextEncoder().encode(control.value || '').length > 72 ? { passwordBytes: true } : null; }

export type PortalRole = 'student' | 'faculty' | 'parent' | 'admin';

interface RoleConfig {
  badge: string;
  roleTag: string;
  signInTitle: string;
  signInSubtitle: string;
  idLabel: string;
  idPlaceholder: string;
  signUpTitle: string;
  signUpSubtitle: string;
  signUpIdLabel: string;
  signUpIdPlaceholder: string;
  overlayHeading: string;
  overlayDesc: string;
  features: string[];
}

const PORTAL_CONFIGS: Record<PortalRole, RoleConfig> = {
  admin: { badge: 'ADMIN PORTAL', roleTag: 'Admin', signInTitle: 'Admin Sign In', signInSubtitle: 'Sign in with your authorized administrative credentials.', idLabel: 'Admin ID or Email', idPlaceholder: 'Admin ID or email', signUpTitle: '', signUpSubtitle: '', signUpIdLabel: '', signUpIdPlaceholder: '', overlayHeading: 'EduERP Administration', overlayDesc: 'Use your authorized administrator account.', features: [] },
  student: {
    badge: 'STUDENT PORTAL',
    roleTag: 'Student',
    signInTitle: 'Sign In to Student Portal',
    signInSubtitle: 'Access your courses, attendance records, assignments, and academic results.',
    idLabel: 'Enrollment Number or Student Email',
    idPlaceholder: 'STU-2026-104 or student@institution.edu',
    signUpTitle: 'Activate Student Account',
    signUpSubtitle: 'Verify your enrollment details to set up your learning workspace.',
    signUpIdLabel: 'Enrollment / Roll No.',
    signUpIdPlaceholder: 'STU-2026-104',
    overlayHeading: 'New to EduERP Student?',
    overlayDesc: 'Activate your student account to explore courses, submit assignments, and track exam grades.',
    features: [
      'Course Materials & Timetable',
      'Live Attendance & Exam Results',
      'Assignments & Digital Library'
    ]
  },
  faculty: {
    badge: 'FACULTY PORTAL',
    roleTag: 'Faculty',
    signInTitle: 'Sign In to Faculty Portal',
    signInSubtitle: 'Enter your institutional credentials to access your academic workspace.',
    idLabel: 'Employee ID or Official Email',
    idPlaceholder: 'FAC-2026-04 or faculty@institution.edu',
    signUpTitle: 'Activate Faculty Account',
    signUpSubtitle: 'Verify your employee credentials to initialize your academic workspace.',
    signUpIdLabel: 'Employee ID',
    signUpIdPlaceholder: 'FAC-2026-04',
    overlayHeading: 'New to EduERP Faculty?',
    overlayDesc: 'Activate your institutional account to access teaching schedules, question banks, and evaluations.',
    features: [
      'Class & Timetable Management',
      'Attendance & Marks Approval',
      'Question Papers & Evaluations'
    ]
  },
  parent: {
    badge: 'PARENT PORTAL',
    roleTag: 'Parent',
    signInTitle: 'Sign In to Parent Portal',
    signInSubtitle: 'Stay connected with your child’s academic progress, attendance, and institutional updates.',
    idLabel: 'Registered Mobile or Parent Email',
    idPlaceholder: 'parent@email.com',
    signUpTitle: 'Activate Parent Account',
    signUpSubtitle: 'Link your ward’s enrollment ID to monitor academic updates and fee receipts.',
    signUpIdLabel: 'Ward Enrollment ID',
    signUpIdPlaceholder: 'STU-2026-104',
    overlayHeading: 'New to EduERP Parent?',
    overlayDesc: 'Activate your parent account to view attendance alerts, report cards, and faculty notices.',
    features: [
      'Real-Time Attendance Alerts',
      'Exam Report Cards & Progress',
      'Fee Status & Institutional Notices'
    ]
  }
};

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [ReactiveFormsModule],
  templateUrl: './login.html',
  styleUrl: './login.css'
})
export class Login implements OnInit {
  private fb = inject(FormBuilder);
  private auth = inject(AuthService);
  loading = signal(false);
  message = signal('');
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  isSignUp = signal(false);
  showSignInPassword = signal(false);
  showSignUpPassword = signal(false);

  // Active Role Signal (Default: faculty)
  currentRole = signal<PortalRole>('faculty');

  // Automatically selects text based on currentRole
  config = computed(() => PORTAL_CONFIGS[this.currentRole()]);

  signInForm = this.fb.group({
    email: ['', [Validators.required]],
    password: ['', [Validators.required, passwordBytes]],
    rememberMe: [false]
  });

  signUpForm = this.fb.group({
    userId: ['', Validators.required],
    fullName: ['', Validators.required],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(12), passwordBytes]],
    activationCode: ['', [Validators.required, Validators.pattern(/^[a-fA-F0-9]{64}$/)]]
  });

  ngOnInit(): void {
    this.route.data.subscribe(data => {
      const role = data['role'] as PortalRole;

      if (role && PORTAL_CONFIGS[role]) {
        this.currentRole.set(role);
      }
    });
  }

  toggleMode(signUpState: boolean) {
    this.isSignUp.set(signUpState);
  }

  goBackToPortals(): void {
    this.router.navigate(['/login']);
  }

  onSignIn() {
    if (this.signInForm.invalid || this.loading()) { this.signInForm.markAllAsTouched(); return; }
    const v = this.signInForm.getRawValue(); this.loading.set(true); this.message.set('');
    this.auth.login(this.currentRole(), v.email || '', v.password || '').subscribe({ next: r => { this.loading.set(false); void this.router.navigate(['/' + r.user.role + '/dashboard']); }, error: (error: HttpErrorResponse) => { this.loading.set(false); if (error.status === 429) { const seconds = Number(error.headers.get('Retry-After')); this.message.set(seconds > 0 ? 'Too many attempts. Try again in about ' + Math.ceil(seconds / 60) + ' minute(s).' : 'Too many attempts. Please wait before trying again.'); } else if (error.status === 401) { this.message.set('Invalid credentials or account unavailable.'); } else if (error.status === 0) { this.message.set('Cannot reach the server. Please try again.'); } else { this.message.set('Unable to sign in. Please try again later.'); } } });
  }
  onSignUp() {
    if (this.signUpForm.invalid || this.loading()) { this.signUpForm.markAllAsTouched(); return; }
    const v = this.signUpForm.getRawValue(); this.loading.set(true); this.message.set('');
    const identifier = this.currentRole() === 'parent' ? v.email : v.userId;
    this.auth.activate(this.currentRole(), (identifier || '').trim(), v.password || '', (v.activationCode || '').trim()).subscribe({
      next: r => { this.loading.set(false); this.signInForm.controls.email.setValue((identifier || '').trim()); this.signUpForm.controls.activationCode.reset(); this.signUpForm.controls.password.reset(); this.message.set(r.message); this.isSignUp.set(false); },
      error: (error: HttpErrorResponse) => { this.loading.set(false); this.message.set(error.status === 429 ? 'Too many attempts. Please wait before trying again.' : error.status === 0 ? 'Cannot reach the server. Please try again.' : 'Activation failed. Check your details and code. If you already activated your account, try signing in.'); }
    });
  }
}
