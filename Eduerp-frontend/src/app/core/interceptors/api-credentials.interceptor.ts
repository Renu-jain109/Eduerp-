import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { API_BASE_URL } from '../api-config';
import { AuthService } from '../services/auth.service';

/**
 * The session is an HttpOnly cookie on the API origin (localhost:3000), while the app runs on another origin.
 * Browsers only send that cookie on cross-origin requests made with credentials, so every request to our own API
 * is marked withCredentials here, in one place. Requests to any other origin are left untouched, so the cookie never leaks.
 *
 * If the API answers 401 for a protected portal page, the session is gone: clear the cached user and send the
 * user to the login page of the portal they were on. Auth endpoints themselves are not redirected (the guard handles them).
 */
export const apiCredentialsInterceptor: HttpInterceptorFn = (req, next) => {
  const ownApi = req.url.startsWith(API_BASE_URL);
  const router = inject(Router);
  const auth = inject(AuthService);
  return next(ownApi && !req.withCredentials ? req.clone({ withCredentials: true }) : req).pipe(
    catchError((err: unknown) => {
      if (ownApi && err instanceof HttpErrorResponse && err.status === 401 && !req.url.startsWith(`${API_BASE_URL}/auth/`)) {
        const portal = router.url.match(/^\/(admin|faculty|student)(\/|$)/)?.[1];
        if (portal && !router.url.startsWith(`/${portal}/login`)) {
          auth.user.set(null);
          router.navigateByUrl(`/${portal}/login`);
        }
      }
      return throwError(() => err);
    }),
  );
};
