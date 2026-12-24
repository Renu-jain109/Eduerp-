/**
 * Production settings (used by 
 * ng build, which defaults to the production configuration; angular.json swaps this file in).
 *
 * apiBaseUrl is the URL the BROWSER uses to reach the API, with no trailing slash. The default '/api' means the API is served
 * under the same site as the frontend (a reverse proxy sends /api to the Node backend). That is the recommended set-up: the
 * session cookie stays SameSite=strict and no cross-site CORS is needed.
 *
 * If the API lives on a different host, set the full URL here before building, for example 'https://<your-api-host>/api', and
 * read project-documentation/deployment-hardening.md (CORS_ORIGINS and SESSION_COOKIE_SAMESITE on the backend).
 * No production domain is assumed by this repository.
 */
export const environment = {
  production: true,
  apiBaseUrl: '/api',
};
