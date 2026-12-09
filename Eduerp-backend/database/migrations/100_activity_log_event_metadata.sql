-- Add metadata for new events. Historical audit rows keep NULL metadata.
ALTER TABLE activity_log
  MODIFY performed_by BIGINT UNSIGNED NULL,
  MODIFY action ENUM('created','updated','archived','restored','linked','unlinked','activated','suspended','reactivated',
    'signed_in','signed_out','activation_attempt','access_denied','activation_code_issued') NOT NULL,
  ADD COLUMN event_type ENUM('data_change','security','authentication') NULL,
  ADD COLUMN outcome ENUM('success','failed') NULL,
  ADD COLUMN performer_role VARCHAR(32) NULL,
  ADD COLUMN ip_address VARCHAR(45) NULL,
  ADD COLUMN device_info VARCHAR(255) NULL,
  ADD COLUMN previous_values JSON NULL,
  ADD COLUMN updated_values JSON NULL,
  ADD INDEX ix_al_event_type (event_type, created_at, id),
  ADD INDEX ix_al_outcome (outcome, created_at, id),
  ADD INDEX ix_al_role (performer_role, created_at, id);
