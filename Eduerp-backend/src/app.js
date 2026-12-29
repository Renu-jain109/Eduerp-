const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const app = express();
app.use(helmet());
// Deployment-sensitive settings (CORS origins, cookie flags, proxy trust) come from the environment and are validated at start-up.
// See src/config/security.js and project-documentation/deployment-hardening.md.
const security = require('./config/security');
if (process.env.VERCEL) require('./middleware/session').secret();
app.set('trust proxy', security.trustProxy());
security.sessionCookieOptions(); // fail fast on an unsafe cookie configuration
const allowedOrigins = security.allowedOrigins();
app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  exposedHeaders: ['Retry-After'],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key']
}));
// CSRF: an unsafe request from a browser origin that is not allowed is refused before any route runs.
app.use('/api', security.originGuard(allowedOrigins));
app.use('/api/auth', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !allowedOrigins.includes(req.get('origin'))) {
    return res.status(403).json({ success: false, message: 'Invalid origin.' });
  }
  next();
});
const regularJson = express.json({ limit: '16kb' });
const curriculumJson = express.json({ limit: '256kb' });
const studentImportJson = express.json({ limit: '128kb' });
app.use((req, res, next) => {
  const route = req.path.replace(/\/$/, '');
  if (req.method === 'POST' && (route === '/api/students/imports' || route === '/api/students/imports/validate')) {
    return studentImportJson(req, res, next);
  }
  return (req.path.startsWith('/api/curricula/') || req.path === '/api/curricula'
    ? curriculumJson : regularJson)(req, res, next);
});
app.use(express.urlencoded({ extended: true, limit: '16kb' }));
app.use('/api', require('./middleware/activityAudit'));
// Tags each API prefix with its permission group. authorize() in middleware/session.js enforces the matrix.
require('./middleware/permissionGate').mount(app);
app.use('/api/permissions', require('./routes/permissions.routes'));
app.get('/api/health', (req, res) => res.json({ success: true, message: 'EduERP backend is running' }));
app.use('/api/admissions', require('./routes/publicAdmissions.routes'));
app.use('/api/documents', require('./routes/sharedDocuments.routes'));
app.use('/api/auth', require('./routes/auth.routes'));
app.use('/api/dashboard', require('./routes/dashboard.routes'));
app.use('/api/student-services', require('./routes/studentServices.routes'));
app.use('/api/student-portal', require('./routes/studentPortal.routes'));
app.use('/api/search', require('./routes/search.routes'));
app.use('/api/sections', require('./routes/section.routes'));
app.use('/api/batches', require('./routes/batch.routes'));
app.use('/api/subjects', require('./routes/subject.routes'));
app.use('/api/curricula', require('./routes/curriculum.routes'));
app.use('/api/academic-progression', require('./routes/academicProgression.routes'));
app.use('/api/faculty', require('./routes/faculty.routes'));
app.use('/api/designations', require('./routes/designation.routes'));
app.use('/api/academic-years', require('./routes/academicYear.routes'));
app.use('/api/academic-calendar', require('./routes/academicCalendar.routes'));
app.use('/api/departments', require('./routes/department.routes'));
app.use('/api/courses', require('./routes/course.routes'));
app.use('/api/semesters', require('./routes/semester.routes'));
app.use('/api/subject-allocations', require('./routes/subjectAllocation.routes'));
app.use('/api/attendance', require('./routes/attendance.routes'));
app.use('/api/attendance-analytics', require('./routes/attendanceAnalytics.routes'));
app.use('/api/students', require('./routes/student.routes'));
app.use('/api/user-accounts', require('./routes/userAccount.routes'));
app.use('/api/activity-log', require('./routes/activityLog.routes'));
app.use('/api/notices', require('./routes/notice.routes'));
app.use('/api/notifications', require('./routes/notification.routes'));
app.use('/api/messages', require('./routes/messages.routes'));
app.use('/api/timetable', require('./routes/timetable.routes'));
app.use('/api/examinations', require('./routes/examination.routes'));
app.use('/api/internal-assessments', require('./routes/internalAssessment.routes'));
app.use('/api/results', require('./routes/results.routes'));
app.use('/api/session-management', require('./routes/sessionManagement.routes'));
app.use('/api/payments', require('./routes/payment.routes'));
app.use('/api/faculty-reports', require('./routes/facultyReport.routes'));
app.use('/api/student-performance', require('./routes/studentPerformance.routes'));
app.use('/api/admission-reports', require('./routes/admissionReports.routes'));
app.use('/api/syllabus', require('./routes/syllabus.routes'));
app.use('/api/faculty-teaching', require('./routes/facultyTeaching.routes'));
app.use('/api/faculty-calendar', require('./routes/facultyCalendar.routes'));
app.use('/api/faculty-examinations', require('./routes/facultyExaminations.routes'));
app.use('/api/faculty-assessments', require('./routes/facultyAssessments.routes'));
app.use('/api/faculty-academic-requests', require('./routes/facultyAcademicRequests.routes'));
app.use('/api/faculty-student-performance', require('./routes/facultyStudentPerformance.routes'));
app.use('/api/faculty-study-materials', require('./routes/facultyStudyMaterials.routes'));
app.use('/api/faculty-classes', require('./routes/facultyClasses.routes'));
app.use('/api/faculty-results', require('./routes/facultyResults.routes'));
app.use('/api/faculty-documents', require('./routes/facultyDocuments.routes'));
app.use('/api/faculty-messages', require('./routes/facultyMessages.routes'));
app.use('/api/faculty-duties', require('./routes/facultyDuties.routes'));
app.use('/api/faculty-attendance', require('./routes/facultyAttendance.routes'));
app.use('/api/faculty-mentoring', require('./routes/facultyMentoring.routes'));
app.use('/api/faculty-notices', require('./routes/facultyNotices.routes'));
app.use('/api/faculty-assignments', require('./routes/facultyAssignments.routes'));
app.use('/api/system-settings', require('./routes/systemSettings.routes'));
app.use('/api/mentor-allocations', require('./routes/mentorAllocation.routes'));
app.use('/api/academic-requests', require('./routes/academicRequest.routes'));
app.use('/api/fee-structures', require('./routes/feeStructure.routes'));
app.use('/api/faculty-responsibilities', require('./routes/facultyResponsibility.routes'));
app.use('/api/student-mentoring', require('./routes/studentMentoring.routes'));
app.use('/api/fee-collection', require('./routes/feeCollection.routes'));
app.use('/api/fee-reports', require('./routes/feeReport.routes'));
app.use('/api/examination-reports', require('./routes/examinationReports.routes'));
app.use('/api/study-materials', require('./routes/studyMaterial.routes'));
app.use('/api/assignments', require('./routes/assignment.routes'));
app.use('/api/backup-recovery', require('./routes/backupRecovery.routes'));
app.use('/api/roles-permissions', require('./routes/rolesPermissions.routes'));
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ success: false, message: 'Invalid JSON.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ success: false, message: 'Request too large.' });
  return res.status(500).json({ success: false, message: 'Internal server error.' });
});
module.exports = app;
