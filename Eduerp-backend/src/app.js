const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const app = express();
app.use(helmet());
const allowedOrigins = [
  process.env.FRONTEND_ORIGIN || 'http://localhost:4200',
  'http://localhost:4200',
  'http://127.0.0.1:4200',
  'http://localhost:4500'
];

app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  exposedHeaders: ['Retry-After'],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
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
app.get('/api/health', (req, res) => res.json({ success: true, message: 'EduERP backend is running' }));
app.use('/api/admissions', require('./routes/publicAdmissions.routes'));
app.use('/api/documents', require('./routes/sharedDocuments.routes'));
app.use('/api/auth', require('./routes/auth.routes'));
app.use('/api/dashboard', require('./routes/dashboard.routes'));
app.use('/api/student-portal', require('./routes/studentPortal.routes'));
app.use('/api/search', require('./routes/search.routes'));
app.use('/api/student-portal', require('./routes/studentPortal.routes'));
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
app.use('/api/students', require('./routes/student.routes'));
app.use('/api/parents', require('./routes/parent.routes'));
app.use('/api/user-accounts', require('./routes/userAccount.routes'));
app.use('/api/activity-log', require('./routes/activityLog.routes'));
app.use('/api/notices', require('./routes/notice.routes'));
app.use('/api/notifications', require('./routes/notification.routes'));
app.use('/api/timetable', require('./routes/timetable.routes'));
app.use('/api/examinations', require('./routes/examination.routes'));
app.use('/api/internal-assessments', require('./routes/internalAssessment.routes'));
app.use('/api/results', require('./routes/results.routes'));
app.use('/api/session-management', require('./routes/sessionManagement.routes'));
app.use('/api/student-performance', require('./routes/studentPerformance.routes'));
app.use('/api/syllabus', require('./routes/syllabus.routes'));
app.use('/api/system-settings', require('./routes/systemSettings.routes'));
app.use('/api/roles-permissions', require('./routes/rolesPermissions.routes'));
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ success: false, message: 'Invalid JSON.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ success: false, message: 'Request too large.' });
  return res.status(500).json({ success: false, message: 'Internal server error.' });
});
module.exports = app;
