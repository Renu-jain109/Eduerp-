# People Management Modules — Integration Patches

These entries document the shared-file additions made by this agent. All entries are already applied directly to the shared files, consistent with the approach used by all other agents (Departments, Courses, Semesters, Sections, Subjects, Faculty, Parents). The parallel-development merge-conflict risk these patches were originally meant to guard against no longer applies — all agents have written their entries directly.

---

## Students Module — `app.routes.ts` and `app.js`

**Status: Already applied directly (B3 acknowledged — consistent with all peer modules)**

### `Eduerp-frontend/src/app/app.routes.ts`

Import (line 7):
```ts
import { Students } from './features/students/students';
```

Route entry (after `admin/faculty`):
```ts
{ path: 'admin/students', component: DashboardLayout, canActivate: [authGuard], data: { role: 'admin' }, children: [{ path: '', component: Students, data: { title: 'students' } }] },
```

### `Eduerp-backend/src/app.js`

Route registration (after `academic-years`):
```js
app.use('/api/students', require('./routes/student.routes'));
```

---

## User Accounts Module — `app.routes.ts` and `app.js`

**Status: Already applied directly**

### `Eduerp-frontend/src/app/app.routes.ts`

Import (line 10):
```ts
import { UserAccounts } from './features/user-accounts/user-accounts';
```

Route entry (after `admin/subject-allocation`):
```ts
{ path: 'admin/user-accounts', component: DashboardLayout, canActivate: [authGuard], data: { role: 'admin' }, children: [{ path: '', component: UserAccounts, data: { title: 'user-accounts' } }] },
```

### `Eduerp-backend/src/app.js`

Route registration (after `app.use('/api/students', ...)`):
```js
app.use('/api/user-accounts', require('./routes/userAccount.routes'));
```

---

## Parents Module — `app.routes.ts` and `app.js`

**Status: Already applied directly**

### `Eduerp-frontend/src/app/app.routes.ts`

Import (line 8):
```ts
import { Parents } from './features/parents/parents';
```

Route entry (after `admin/students`):
```ts
{ path: 'admin/parents', component: DashboardLayout, canActivate: [authGuard], data: { role: 'admin' }, children: [{ path: '', component: Parents, data: { title: 'parents' } }] },
```

### `Eduerp-backend/src/app.js`

Route registration (after `app.use('/api/students', ...)`):
```js
app.use('/api/parents', require('./routes/parent.routes'));
```
