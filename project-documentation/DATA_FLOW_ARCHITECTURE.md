# My Program Module - Data Flow & Architecture

## System Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│                     STUDENT'S BROWSER                            │
├─────────────────────────────────────────────────────────────────┤
│                                                                   │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  Angular Application (http://localhost:4200)             │   │
│  │                                                           │   │
│  │  ┌─────────────────────────────────────────────────────┐ │   │
│  │  │ DashboardLayout Component                           │ │   │
│  │  │  - Purple gradient navbar                           │ │   │
│  │  │  - Styled sidebar with navigation                   │ │   │
│  │  │  - Main content area                                │ │   │
│  │  │                                                     │ │   │
│  │  │  ┌──────────────────────────────────────────────┐  │ │   │
│  │  │  │ MyProgram Component                          │  │ │   │
│  │  │  │  - Loading state management                  │  │ │   │
│  │  │  │  - Error handling                            │  │ │   │
│  │  │  │  - Data display (7 sections)                 │  │ │   │
│  │  │  │  - Responsive styling                        │  │ │   │
│  │  │  │                                              │  │ │   │
│  │  │  │  Sections:                                   │  │ │   │
│  │  │  │  1. Program Details                          │  │ │   │
│  │  │  │  2. Enrollment Info                          │  │ │   │
│  │  │  │  3. Credit Summary                           │  │ │   │
│  │  │  │  4. Academic Progress                        │  │ │   │
│  │  │  │  5. Curriculum Grid                          │  │ │   │
│  │  │  │  6. Semester Timeline                        │  │ │   │
│  │  │  │  7. Documents                                │  │ │   │
│  │  │  └──────────────────────────────────────────────┘  │ │   │
│  │  │                 ↕ Inject                           │ │   │
│  │  │  ┌──────────────────────────────────────────────┐  │ │   │
│  │  │  │ StudentPortalService                         │  │ │   │
│  │  │  │  - HttpClient dependency                     │  │ │   │
│  │  │  │  - getMyProgram() method                     │  │ │   │
│  │  │  │  - API endpoint: /api/student-portal/...    │  │ │   │
│  │  │  │  - Request headers: withCredentials: true   │  │ │   │
│  │  │  │  - StudentProgram interface                 │  │ │   │
│  │  │  └──────────────────────────────────────────────┘  │ │   │
│  │  └─────────────────────────────────────────────────────┘ │   │
│  │                                                           │   │
│  │  API_BASE_URL = "http://localhost:3000/api"             │   │
│  └──────────────────────────────────────────────────────────┘   │
│                           ↕ HTTP Request (GET)                   │
│                   with Cookie (session token)                     │
└─────────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────────┐
│                   BACKEND SERVER (PORT 3000)                     │
├─────────────────────────────────────────────────────────────────┤
│                                                                   │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │ Express Application                                      │   │
│  │                                                           │   │
│  │  GET /api/student-portal/my-program                      │   │
│  │          ↓                                                │   │
│  │  ┌─────────────────────────────────────────────────────┐ │   │
│  │  │ Middleware Chain                                    │ │   │
│  │  │  1. authenticate - Verify session cookie            │ │   │
│  │  │  2. authorize('student') - Check role               │ │   │
│  │  │  3. Set req.user.id from session                    │ │   │
│  │  └─────────────────────────────────────────────────────┘ │   │
│  │          ↓                                                │   │
│  │  ┌─────────────────────────────────────────────────────┐ │   │
│  │  │ StudentPortalController.getMyProgram()              │ │   │
│  │  │                                                     │ │   │
│  │  │  const studentId = req.user.id;                   │ │   │
│  │  │  (Never trust frontend student_id)                │ │   │
│  │  │                                                     │ │   │
│  │  │  Executes 4 database queries:                      │ │   │
│  │  │  1. enrollmentQuery - Get active enrollment        │ │   │
│  │  │  2. creditsQuery - Calculate credits              │ │   │
│  │  │  3. progressQuery - Get semester progress         │ │   │
│  │  │  4. curriculumQuery - Get curriculum structure    │ │   │
│  │  └─────────────────────────────────────────────────────┘ │   │
│  │          ↓                                                │   │
│  │  ┌─────────────────────────────────────────────────────┐ │   │
│  │  │ Database Connection Pool                            │ │   │
│  │  │  - Connection string: DB_HOST, DB_USER, DB_PASS   │ │   │
│  │  │  - Query execution via promisified pool.query()    │ │   │
│  │  │  - All queries parameterized (?  placeholders)     │ │   │
│  │  └─────────────────────────────────────────────────────┘ │   │
│  │          ↓                                                │   │
│  │  Response: JSON object with:                             │   │
│  │  {                                                       │   │
│  │    success: true,                                       │   │
│  │    data: {                                              │   │
│  │      program, enrollment, credits, progress,           │   │
│  │      currentSemester, semesters, curriculum,           │   │
│  │      documents                                          │   │
│  │    }                                                    │   │
│  │  }                                                       │   │
│  └──────────────────────────────────────────────────────────┘   │
│                                                                   │
└─────────────────────────────────────────────────────────────────┘
                              ↓
        ┌───────────────────────────────────────────┐
        │      MySQL Database (Port 3306)           │
        │                                           │
        │  Tables Used:                             │
        │  ├── enrollments                          │
        │  ├── courses                              │
        │  ├── departments                          │
        │  ├── academic_years                       │
        │  ├── semesters                            │
        │  ├── sections                             │
        │  ├── section_batches                      │
        │  ├── subject_allocations                  │
        │  ├── subject_mappings                     │
        │  ├── subjects                             │
        │  └── grades                               │
        │                                           │
        └───────────────────────────────────────────┘
```

## Data Flow - Step by Step

### 1. User Navigates to My Program
```
Browser → URL: /student/my-program
         ↓
         Route Guard (authGuard)
         ↓
         Check: User authenticated? Role = 'student'?
         ↓
         Load DashboardLayout + MyProgram component
```

### 2. Component Initialization
```
MyProgram.ngOnInit()
         ↓
         this.loading = true
         ↓
         this.studentPortalService.getMyProgram()
         ↓
         HTTP GET request to backend
```

### 3. HTTP Request
```
Request:
  URL: http://localhost:3000/api/student-portal/my-program
  Method: GET
  Headers:
    - Cookie: sessionId=<session_token>
    - Content-Type: application/json
  Credentials: include
         ↓
         Express receives request
         ↓
         Middleware chain processes:
           1. Session middleware
           2. Authentication (verify session)
           3. Authorization (check role)
```

### 4. Backend Processing
```
Controller: StudentPortalController.getMyProgram()

Step 1: Extract Student ID from Session
  req.user.id = authenticated student's ID
  (This is NEVER trusted from frontend)

Step 2: Query 1 - Get Enrollment Details
  SQL: SELECT e.*, c.*, d.*, ay.*, sb.*, sec.*, sem.*
       FROM enrollments e
       JOIN courses c ON e.course_id = c.id
       JOIN departments d ON c.department_id = d.id
       JOIN academic_years ay ON e.academic_year_id = ay.id
       LEFT JOIN section_batches sb ON e.batch_id = sb.id
       LEFT JOIN sections sec ON e.section_id = sec.id
       LEFT JOIN semesters sem ON ...
       WHERE e.student_id = ? AND e.status = 'active'
       LIMIT 1
  
  Parameter: studentId (from req.user.id)
  Result: enrollment object with all program details

Step 3: Query 2 - Calculate Credits
  SQL: SELECT 
         SUM(sm.credits) as total_credits,
         SUM(CASE WHEN gr.id IS NOT NULL THEN sm.credits ELSE 0 END) as earned_credits,
         COUNT(DISTINCT CASE WHEN gr.id IS NULL THEN sp.id ELSE NULL END) as remaining_subjects,
         COUNT(DISTINCT sp.id) as total_subjects
       FROM subject_allocations sa
       JOIN subject_mappings sm ON sa.subject_mapping_id = sm.id
       JOIN subjects sp ON sm.subject_id = sp.id
       LEFT JOIN grades gr ON gr.student_id = ? 
         AND gr.subject_mapping_id = sm.id
         AND gr.academic_year_id = ?
       WHERE sa.course_id = ? AND sa.academic_year_id = ?
  
  Parameters: studentId, academicYearId, courseId
  Result: credit statistics

Step 4: Query 3 - Semester Progress
  SQL: SELECT sem.*, COUNT(DISTINCT sp.id) as total_subjects,
         COUNT(DISTINCT CASE WHEN gr.id IS NOT NULL THEN sp.id END) as completed_subjects,
         AVG(gr.score) as average_gpa
       FROM semesters sem
       LEFT JOIN subject_allocations sa ON ...
       LEFT JOIN subject_mappings sm ON ...
       LEFT JOIN subjects sp ON ...
       LEFT JOIN grades gr ON gr.student_id = ? 
         AND gr.subject_mapping_id = sm.id
       WHERE sem.academic_year_id = ?
       GROUP BY sem.id ORDER BY sem.number
  
  Parameters: studentId, academicYearId
  Result: array of semester progress objects

Step 5: Query 4 - Curriculum Structure
  SQL: SELECT sem.*, 
         COUNT(DISTINCT sp.id) as total_subjects,
         SUM(sm.credits) as semester_credits
       FROM subject_allocations sa
       JOIN semesters sem ON sa.semester_id = sem.id
       JOIN subject_mappings sm ON sa.subject_mapping_id = sm.id
       JOIN subjects sp ON sm.subject_id = sp.id
       WHERE sa.course_id = ? AND sa.academic_year_id = ?
       GROUP BY sem.id ORDER BY sem.number
  
  Parameters: courseId, academicYearId
  Result: curriculum structure for all semesters

Step 6: Transform and Return Response
  Response: {
    success: true,
    data: {
      program: { code, title, type, duration, department, status },
      enrollment: { enrollmentDate, intakeYear, currentSemester, section, batch },
      credits: { total, earned, remaining, cgpa },
      progress: { percentage, totalSubjects, completedSubjects, remainingSubjects },
      currentSemester: { id, number, title, startDate, endDate, subjects },
      semesters: [ array of semester objects ],
      curriculum: [ array of curriculum objects ],
      documents: [ mock documents ]
    }
  }
```

### 5. HTTP Response
```
Response:
  Status: 200 OK
  Headers:
    - Content-Type: application/json
    - Set-Cookie: sessionId=<refresh_if_needed>
  Body: JSON response from Step 6
         ↓
         Browser receives response
         ↓
         Angular parses JSON
         ↓
         Service returns Observable
```

### 6. Frontend Data Processing
```
MyProgram Component:
  subscribe() receives response
         ↓
         if (response.success) {
           this.programData = response.data
         }
         ↓
         this.loading = false
         ↓
         Template re-renders with data
```

### 7. UI Rendering
```
Template (*ngIf="programData && !loading"):
  ├── Page Header
  │   ├── Title: "My Program"
  │   └── Subtitle
  │
  ├── Program Info Cards Row
  │   ├── Program Card: {{ programData.program }}
  │   ├── Enrollment Card: {{ programData.enrollment }}
  │   └── Credits Card: {{ programData.credits }}
  │
  ├── Progress Section
  │   ├── Progress Bar: width = {{ progress }}%
  │   ├── Color: getProgressColor(percentage)
  │   └── Stats: {{ completedSubjects }}/{{ totalSubjects }}
  │
  ├── Curriculum Section
  │   └── Grid: *ngFor="let sem of curriculum"
  │
  ├── Timeline Section
  │   └── Timeline: *ngFor="let sem of semesters"
  │
  └── Documents Section
      └── Grid: *ngFor="let doc of documents"
```

## Data Structure

### Input: Student Session
```typescript
req.user = {
  id: 1,           // Student ID (from database)
  email: "...",
  role: "student",
  sessionId: "..."
}
```

### Processing: Database Queries
```typescript
// From enrollments table
enrollment = {
  student_id: 1,
  course_id: 5,
  academic_year_id: 2,
  section_id: 10,
  batch_id: 3,
  enrollment_date: "2024-01-15",
  status: "active"
}

// Joined with courses
course = {
  id: 5,
  title: "Master's in Computer Science",
  code: "MCS-2024",
  duration_semesters: 4,
  department_id: 2
}

// Joined with departments
department = {
  id: 2,
  title: "Computer Science"
}

// Etc. for all joined tables...
```

### Output: StudentProgram Interface
```typescript
{
  program: {
    code: "MCS-2024",
    title: "Master's in Computer Science",
    type: "Postgraduate",
    duration: "4 Semesters",
    department: "Computer Science",
    status: "Enrolled & Active",
    completionDate: null
  },
  enrollment: {
    enrollmentDate: "2024-01-15",
    intakeYear: "2024",
    currentSemester: 2,
    section: "CS-A",
    batch: "2024-Batch-1"
  },
  credits: {
    total: 120,
    earned: 60,
    remaining: 60,
    cgpa: 8.72
  },
  progress: {
    percentage: 50,
    totalSubjects: 24,
    completedSubjects: 12,
    remainingSubjects: 12
  },
  currentSemester: {
    id: 7,
    number: 2,
    title: "Spring 2024",
    startDate: "2024-02-01",
    endDate: "2024-05-31",
    subjects: []
  },
  semesters: [
    { id: 6, number: 1, title: "Fall 2024", ... },
    { id: 7, number: 2, title: "Spring 2024", ... },
    ...
  ],
  curriculum: [
    { semester_id: 1, semester_title: "Fall 2024", total_subjects: 6, semester_credits: 30 },
    { semester_id: 2, semester_title: "Spring 2024", total_subjects: 6, semester_credits: 30 },
    ...
  ],
  documents: [
    { id: 1, title: "Program Brochure", type: "pdf", size: "1.2 MB", url: "..." },
    ...
  ]
}
```

## Error Handling Flow

```
Backend Error Handling:
  ├── Missing Enrollment
  │   └── Return: { success: false, message: "No active enrollment found", status: 404 }
  │
  ├── Database Error
  │   └── Catch in try-catch
  │       └── Return: { success: false, message: "Failed to fetch program details", status: 500 }
  │
  └── Authentication Error
      └── Middleware rejects request (401 Unauthorized)

Frontend Error Handling:
  subscribe({
    next: (response) => {
      if (response.success) {
        // Show data
      } else {
        // Show error from response.message
      }
    },
    error: (err) => {
      this.error = err.error?.message || 'Failed to load program data'
      // Show error state
    }
  })

UI Error States:
  ├── Loading: Show spinner
  ├── Error: Show error message with retry button
  └── Success: Show all data sections
```

## Security Considerations

```
Authentication:
  ✓ Session cookie required for all requests
  ✓ Session validated by middleware
  ✓ Invalid/expired session → 401 error

Authorization:
  ✓ Student role required (checked by middleware)
  ✓ Non-student → 403 error

Student Context:
  ✓ Student ID from req.user.id (authenticated)
  ✓ Never uses frontend student_id parameter
  ✓ SQL queries parameterized (prevents injection)
  ✓ All WHERE clauses filter by authenticated student_id

Data Privacy:
  ✓ Student can only access own data
  ✓ No sensitive data in response (passwords, etc.)
  ✓ URLs use HTTPS in production
  ✓ CORS configured to allow only frontend origin
```
