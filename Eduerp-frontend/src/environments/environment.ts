/**
 * Development settings (used by 
 * ng serve, 
 * ng build --configuration development and unit tests).
 * The backend runs on port 3000 (Eduerp-backend: npm run dev). The browser sends the HttpOnly session cookie to this origin.
 */
export const environment = {
  production: false,
  apiBaseUrl: 'http://localhost:3000/api',
};
