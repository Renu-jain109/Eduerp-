-- Migration: activity_log
-- Records genuine administrative activities for the Activity History module.
-- Separate from auth audit logs (auth_sessions). Read-only to end users.

CREATE TABLE IF NOT EXISTS activity_log (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  performed_by BIGINT UNSIGNED NOT NULL,          -- users.id
  performer_name VARCHAR(200) NOT NULL,            -- denormalised for read performance
  module VARCHAR(60) NOT NULL,                     -- e.g. 'students', 'departments'
  action ENUM('created','updated','archived','restored','linked','unlinked','activated','suspended','reactivated') NOT NULL,
  entity_id BIGINT UNSIGNED NULL,                  -- primary key of affected record
  entity_label VARCHAR(255) NULL,                  -- human-readable label, e.g. student ID or name
  description TEXT NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX ix_al_created  (created_at DESC),
  INDEX ix_al_module   (module),
  INDEX ix_al_action   (action),
  INDEX ix_al_performer(performed_by),
  CONSTRAINT fk_al_user FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
