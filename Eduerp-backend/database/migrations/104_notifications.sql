-- Apply after 001, 071 and 103. Notice read receipts remain authoritative.
CREATE TABLE notification_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  event_key VARCHAR(190) NOT NULL, category VARCHAR(50) NOT NULL,
  title VARCHAR(255) NOT NULL, message TEXT NOT NULL, navigation_path VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_notification_event_key (event_key), INDEX ix_notification_created (created_at,id)
) ENGINE=InnoDB;
CREATE TABLE notification_recipients (
  notification_id BIGINT UNSIGNED NOT NULL, identity_id BIGINT UNSIGNED NOT NULL, read_at DATETIME NULL,
  PRIMARY KEY (notification_id,identity_id), INDEX ix_notification_recipient (identity_id,read_at,notification_id),
  FOREIGN KEY (notification_id) REFERENCES notification_events(id) ON DELETE CASCADE,
  FOREIGN KEY (identity_id) REFERENCES institutional_identities(id)
) ENGINE=InnoDB;
