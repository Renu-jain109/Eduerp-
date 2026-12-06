import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { AuthService, Role } from '../services/auth.service';
export const authGuard: CanActivateFn = route => {
  const auth = inject(AuthService); const router = inject(Router); const role = route.data['role'] as Role;
  return auth.restore().pipe(map(user => !user ? router.createUrlTree([role === 'admin' ? '/admin/login' : `/${role}/login`]) : user.role === role ? true : router.createUrlTree([`/${user.role}/dashboard`])));
};
