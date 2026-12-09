-- Migration 109: Allow multiple attendance sessions per allocation per date
-- Purpose: Allow multiple attendance sessions on the same date for the same allocation
--          when they correspond to different timetable slots (e.g. two theory periods in one day).
--
-- Background:
--   migration 080_allocation_attendance.sql created attendance_sessions with:
--     UNIQUE KEY uq_attendance_allocation_date (allocation_id, session_date)
--   This prevents more than one session per allocation per calendar day.
--   The fix is to widen the key to include timetable_slot_id; MySQL treats NULL
--   as distinct in a UNIQUE index, so legacy records (NULL slot) never conflict
--   with each other, while (allocation, date, non-null slot) triples are enforced.
--
-- Changes:
--   1. Add column  timetable_slot_id  BIGINT UNSIGNED NULL (FK → timetable_entries.id)
--   2. Drop old unique key  uq_attendance_allocation_date
--   3. Add new unique key   uq_attendance_session_slot  on (allocation_id, session_date, timetable_slot_id)
--
-- Safety:
--   - No data is modified; existing rows keep NULL in the new column.
--   - The old FK column timetable_entry_id added by migration 108 is unaffected.
--   - Rollback section is provided at the bottom.
-- ============================================================

-- UP
ALTER TABLE attendance_sessions
  ADD COLUMN timetable_slot_id BIGINT UNSIGNED NULL AFTER updated_at,
  ADD CONSTRAINT fk_att_sess_slot
      FOREIGN KEY (timetable_slot_id)
      REFERENCES timetable_entries(id)
      ON DELETE SET NULL
      ON UPDATE CASCADE,
  DROP INDEX uq_attendance_allocation_date,
  ADD UNIQUE KEY uq_attendance_session_slot (allocation_id, session_date, timetable_slot_id);

-- ============================================================
-- DOWN (rollback — execute these statements to reverse the migration)
-- ============================================================
-- ALTER TABLE attendance_sessions
--   DROP INDEX uq_attendance_session_slot,
--   DROP FOREIGN KEY fk_att_sess_slot,
--   DROP COLUMN timetable_slot_id,
--   ADD UNIQUE KEY uq_attendance_allocation_date (allocation_id, session_date);
