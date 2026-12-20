# EduERP portal module inventory

The supported login roles are Admin, Faculty and Student. The sidebar and route definitions below are the source of truth for module availability; a listed module is not a claim of completed browser acceptance. Permission settings may hide Admin or Faculty entries.

| Portal | Sidebar groups |
| --- | --- |
| Admin | Overview; Academic Management; People Management; Academic Operations; Student Services; Fees & Finance; Communication; Analytics & Reports; System & Security |
| Faculty | Overview; My Academics; Teaching & Assessment; Student Services & Duties; Analytics; Communication |
| Student | Overview; My Academics; Learning & Assessment; Fees & Finance; Student Services; Communication |

Student admissions retains guardian and emergency contact details for institutional records. Historical account records do not provide parent portal access.

See [sidebar definitions](../Eduerp-frontend/src/app/layouts/dashboard-layout/dashboard-layout.ts), [registered routes](../Eduerp-frontend/src/app/app.routes.ts), [API contract](API_CONTRACT.md), and [project status](PROJECT_STATUS.md).
