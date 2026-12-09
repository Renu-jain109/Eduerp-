-- Requires migration 096. Existing progression events keep their action and evidence.
ALTER TABLE student_progression_events
  MODIFY action ENUM('bind','reassign','promote','graduate','select_electives','transfer','withdraw') NOT NULL,
  MODIFY closed_source_id BIGINT UNSIGNED GENERATED ALWAYS AS
    (CASE WHEN action IN ('reassign','promote','graduate','transfer','withdraw') THEN source_period_id ELSE NULL END) STORED,
  ADD CONSTRAINT chk_progression_lifecycle_periods CHECK (
    (action <> 'transfer' OR (source_period_id IS NOT NULL AND target_period_id IS NOT NULL AND source_period_id <> target_period_id))
    AND (action <> 'withdraw' OR target_period_id IS NULL)
  );
