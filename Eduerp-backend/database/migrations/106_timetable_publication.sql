-- Existing schedules remain visible after upgrading.
ALTER TABLE timetable_entries
  ADD COLUMN publication_status ENUM('draft','published') NOT NULL DEFAULT 'published',
  ADD KEY idx_timetable_publication (publication_status, status, weekday);
