-- Messages: reply threads and reusable message templates.
-- NOT executed automatically. Apply only after explicit approval and a fresh backup.
-- Requires migration 130_messages.sql. Not safe to run twice: the ALTER fails the second time (MySQL 8.0 has no ADD COLUMN IF NOT EXISTS).
-- It adds two nullable columns to messages, one index, one foreign key and one new table. No row is deleted.
-- The last statement fills thread_id for existing messages (each existing message becomes its own thread).

ALTER TABLE messages
  ADD COLUMN thread_id BIGINT UNSIGNED NULL AFTER sender_user_id,
  ADD COLUMN parent_message_id BIGINT UNSIGNED NULL AFTER thread_id,
  ADD INDEX ix_messages_thread (thread_id, created_at),
  ADD CONSTRAINT fk_messages_parent FOREIGN KEY (parent_message_id) REFERENCES messages(id) ON DELETE SET NULL;

CREATE TABLE message_templates (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(80) NOT NULL,
  subject VARCHAR(160) NOT NULL,
  body TEXT NOT NULL,
  priority ENUM('low','medium','high') NOT NULL DEFAULT 'medium',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_message_templates_owner FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE KEY uq_message_templates_name (owner_user_id, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

UPDATE messages SET thread_id = id WHERE thread_id IS NULL;
