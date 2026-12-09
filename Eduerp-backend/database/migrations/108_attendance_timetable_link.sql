ALTER TABLE attendance_sessions
  ADD COLUMN timetable_entry_id BIGINT UNSIGNED NULL,
  ADD KEY idx_attendance_timetable_date (timetable_entry_id, session_date),
  ADD CONSTRAINT fk_attendance_timetable FOREIGN KEY (timetable_entry_id) REFERENCES timetable_entries(id);
