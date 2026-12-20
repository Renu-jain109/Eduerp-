-- 146_faculty_documents.sql
-- Faculty > Student Services & Duties > My Documents.
-- Creates three NEW tables. No existing table is altered, and nothing is inserted, updated or deleted in existing data.
-- Depends on: users, academic_years.
-- Binary data stays in MySQL (same rule as shared_documents). Never serve it from a public static directory.
-- Safe to re-run: every statement is CREATE TABLE IF NOT EXISTS.
-- Undo (only if nothing else uses them): DROP TABLE faculty_document_events, faculty_document_shares, faculty_documents;

CREATE TABLE IF NOT EXISTS faculty_documents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  storage_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  academic_year_id BIGINT UNSIGNED NULL,
  title VARCHAR(160) NOT NULL,
  original_filename VARCHAR(180) NOT NULL,
  category ENUM('academic_records','teaching_resources','certifications','institutional_forms','reports','others') NOT NULL,
  description VARCHAR(500) NULL,
  tags JSON NULL,
  mime_type VARCHAR(100) NOT NULL,
  byte_size INT UNSIGNED NOT NULL,
  contents MEDIUMBLOB NOT NULL,
  status ENUM('pending','verified','active','rejected') NOT NULL DEFAULT 'active',
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  rejection_reason VARCHAR(500) NULL,
  valid_till DATE NULL,
  is_deleted TINYINT(1) NOT NULL DEFAULT 0,
  deleted_at DATETIME NULL,
  uploaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_fdoc_owner FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT fk_fdoc_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id),
  CONSTRAINT fk_fdoc_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id),
  KEY ix_fdoc_owner (owner_user_id, is_deleted, uploaded_at),
  KEY ix_fdoc_category (owner_user_id, category, is_deleted),
  KEY ix_fdoc_status (status, is_deleted, uploaded_at),
  KEY ix_fdoc_valid (valid_till)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS faculty_document_shares (
  document_id BIGINT UNSIGNED NOT NULL,
  shared_with_user_id BIGINT UNSIGNED NOT NULL,
  shared_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (document_id, shared_with_user_id),
  CONSTRAINT fk_fdoc_share_doc FOREIGN KEY (document_id) REFERENCES faculty_documents(id) ON DELETE CASCADE,
  CONSTRAINT fk_fdoc_share_user FOREIGN KEY (shared_with_user_id) REFERENCES users(id),
  CONSTRAINT fk_fdoc_share_by FOREIGN KEY (shared_by) REFERENCES users(id),
  KEY ix_fdoc_share_user (shared_with_user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS faculty_document_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  document_id BIGINT UNSIGNED NOT NULL,
  actor_user_id BIGINT UNSIGNED NOT NULL,
  action ENUM('uploaded','updated','downloaded','shared','unshared','verified','rejected','deleted') NOT NULL,
  detail VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_fdoc_event_doc FOREIGN KEY (document_id) REFERENCES faculty_documents(id),
  CONSTRAINT fk_fdoc_event_actor FOREIGN KEY (actor_user_id) REFERENCES users(id),
  KEY ix_fdoc_event_doc (document_id, id),
  KEY ix_fdoc_event_actor (actor_user_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
