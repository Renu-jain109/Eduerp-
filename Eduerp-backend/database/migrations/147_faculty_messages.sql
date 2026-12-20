-- 147_faculty_messages.sql
-- Faculty > Communication > Messages.
-- Creates three NEW tables next to the existing messages tables. No existing table is altered, and nothing is
-- inserted, updated or deleted in existing data. Messages themselves still live in messages / message_recipients.
-- Depends on: 130_messages.sql, 137_messages_threads_templates.sql (messages.thread_id), users, subject_allocations.
-- Safe to re-run: every statement is CREATE TABLE IF NOT EXISTS.
-- Undo (only if nothing else uses them): DROP TABLE message_attachments, message_user_state, message_thread_meta;

-- One row per conversation (thread_id is the id of its first message): its category and, for a class message, the class.
CREATE TABLE IF NOT EXISTS message_thread_meta (
  thread_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  category ENUM('academic','administrative','announcement','general') NOT NULL DEFAULT 'general',
  allocation_id BIGINT UNSIGNED NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_mtm_thread FOREIGN KEY (thread_id) REFERENCES messages(id) ON DELETE CASCADE,
  CONSTRAINT fk_mtm_allocation FOREIGN KEY (allocation_id) REFERENCES subject_allocations(id),
  CONSTRAINT fk_mtm_user FOREIGN KEY (created_by) REFERENCES users(id),
  KEY ix_mtm_allocation (allocation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Each person's own view of a conversation: star and workflow stage. A missing row means "new" and not starred.
CREATE TABLE IF NOT EXISTS message_user_state (
  thread_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  starred TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('new','in_progress','resolved','archived') NOT NULL DEFAULT 'new',
  resolved_at DATETIME NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (thread_id, user_id),
  CONSTRAINT fk_mus_thread FOREIGN KEY (thread_id) REFERENCES messages(id) ON DELETE CASCADE,
  CONSTRAINT fk_mus_user FOREIGN KEY (user_id) REFERENCES users(id),
  KEY ix_mus_user (user_id, status, starred)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Files attached to a message. Binary data stays in MySQL and is only served through owner-checked routes.
CREATE TABLE IF NOT EXISTS message_attachments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  message_id BIGINT UNSIGNED NOT NULL,
  uploaded_by BIGINT UNSIGNED NOT NULL,
  original_filename VARCHAR(180) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  byte_size INT UNSIGNED NOT NULL,
  contents MEDIUMBLOB NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_matt_message FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
  CONSTRAINT fk_matt_user FOREIGN KEY (uploaded_by) REFERENCES users(id),
  KEY ix_matt_message (message_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
