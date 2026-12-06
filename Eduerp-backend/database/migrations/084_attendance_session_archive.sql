-- Adds a reversible session state. Existing sessions remain active; attendance records are unchanged.
ALTER TABLE attendance_sessions
  ADD COLUMN status ENUM('active','archived') NOT NULL DEFAULT 'active',
  ADD INDEX idx_attendance_session_status (status, session_date);
