import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { Login } from './login';

describe('Login', () => {
  let component: Login;
  let fixture: ComponentFixture<Login>;
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [Login], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    fixture = TestBed.createComponent(Login);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });
  it('creates the component', () => expect(component).toBeTruthy());
  it('switches between sign-in and activation', () => {
    component.toggleMode(true);
    expect(component.isSignUp()).toBe(true);
    component.toggleMode(false);
    expect(component.isSignUp()).toBe(false);
  });
  it('updates portal content for the selected role', () => {
    component.currentRole.set('student');
    expect(component.config().roleTag).toBe('Student');
    component.currentRole.set('faculty');
    expect(component.config().roleTag).toBe('Faculty');
  });
  it('submits the student identifier and code, then returns to sign in on success', () => {
    component.currentRole.set('student'); component.isSignUp.set(true);
    component.signUpForm.setValue({ userId: 'STU0001', fullName: 'Test', email: 'test@example.invalid', password: 'test-password-123', activationCode: 'a'.repeat(64) });
    component.onSignUp();
    const request = TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/auth/activate'));
    expect(request.request.body).toEqual({ role: 'student', identifier: 'STU0001', password: 'test-password-123', activationCode: 'a'.repeat(64) });
    request.flush({ success: true, message: 'Account activated successfully. Please sign in.' });
    expect(component.isSignUp()).toBe(false); expect(component.signInForm.controls.email.value).toBe('STU0001');
    expect(component.signUpForm.controls.activationCode.value).toBeNull();
    TestBed.inject(HttpTestingController).verify();
  });
  it('shows the password policy returned by the server during activation', () => {
    component.currentRole.set('student');
    component.signUpForm.setValue({ userId: 'STU0001', fullName: 'Test', email: 'test@example.invalid', password: 'test-password-123', activationCode: 'a'.repeat(64) });
    component.onSignUp();
    const request = TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/auth/activate'));
    request.flush({ success: false, message: 'Password must include an uppercase letter.' }, { status: 400, statusText: 'Bad Request' });
    expect(component.message()).toBe('Password must include an uppercase letter.');
    expect(component.loading()).toBe(false);
    TestBed.inject(HttpTestingController).verify();
  });
});
