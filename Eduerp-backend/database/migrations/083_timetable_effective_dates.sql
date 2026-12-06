-- Existing entries remain open-ended; no existing dates are inferred or changed.
ALTER TABLE timetable_entries
  ADD COLUMN effective_from DATE NULL,
  ADD COLUMN effective_to DATE NULL,
  ADD KEY idx_timetable_effective (effective_from, effective_to);
