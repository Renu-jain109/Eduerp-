-- Apply only after review and approval. No sample data.
CREATE TABLE messages (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sender_user_id BIGINT UNSIGNED NOT NULL,
  subject VARCHAR(160) NOT NULL,
  body TEXT NOT NULL,
  priority ENUM('low','medium','high') NOT NULL DEFAULT 'medium',
  status ENUM('draft','scheduled','sent') NOT NULL DEFAULT 'draft',
  scheduled_at DATETIME NULL,
  sent_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_messages_sender FOREIGN KEY (sender_user_id) REFERENCES users(id),
  INDEX ix_messages_sender_status (sender_user_id,status,created_at),
  INDEX ix_messages_schedule (status,scheduled_at)
) ENGINE=InnoDB;
CREATE TABLE message_recipients (
  message_id BIGINT UNSIGNED NOT NULL,
  recipient_user_id BIGINT UNSIGNED NOT NULL,
  read_at DATETIME NULL,
  PRIMARY KEY (message_id,recipient_user_id),
  INDEX ix_message_recipient (recipient_user_id,read_at,message_id),
  CONSTRAINT fk_message_recipients_message FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
  CONSTRAINT fk_message_recipients_user FOREIGN KEY (recipient_user_id) REFERENCES users(id)
) ENGINE=InnoDB;
