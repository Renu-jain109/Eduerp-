-- Dependencies: existing students, users, institutional_identities and migration 099.
-- Binary data stays in MySQL. Never serve it from a public static directory.
CREATE TABLE document_drafts (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  owner_user_id BIGINT UNSIGNED NULL,
  access_hash BINARY(32) NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_document_draft_user FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT chk_document_draft_access CHECK ((owner_user_id IS NULL) <> (access_hash IS NULL)),
  KEY ix_document_draft_expiry (expires_at)
) ENGINE=InnoDB;

CREATE TABLE shared_documents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  storage_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  draft_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  application_id BIGINT UNSIGNED NULL,
  student_id BIGINT UNSIGNED NULL,
  owner_identity_id BIGINT UNSIGNED NULL,
  category ENUM('photograph','identity_proof','marksheet','transfer_certificate','migration_certificate','supporting') NOT NULL,
  original_filename VARCHAR(180) NOT NULL,
  mime_type VARCHAR(32) NOT NULL,
  byte_size INT UNSIGNED NOT NULL,
  contents MEDIUMBLOB NOT NULL,
  uploaded_by BIGINT UNSIGNED NULL,
  uploaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status ENUM('pending_verification','verified','rejected','archived') NOT NULL DEFAULT 'pending_verification',
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  rejection_reason VARCHAR(500) NULL,
  replaces_id BIGINT UNSIGNED NULL UNIQUE,
  share_with_parent BOOLEAN NOT NULL DEFAULT FALSE,
  faculty_user_id BIGINT UNSIGNED NULL,
  CONSTRAINT chk_shared_document_owner CHECK ((draft_id IS NOT NULL) + (application_id IS NOT NULL)
    + (student_id IS NOT NULL) + (owner_identity_id IS NOT NULL) = 1),
  CONSTRAINT fk_shared_document_draft FOREIGN KEY (draft_id) REFERENCES document_drafts(id) ON DELETE CASCADE,
  CONSTRAINT fk_shared_document_application FOREIGN KEY (application_id) REFERENCES student_admission_requests(id),
  CONSTRAINT fk_shared_document_student FOREIGN KEY (student_id) REFERENCES students(id),
  CONSTRAINT fk_shared_document_identity FOREIGN KEY (owner_identity_id) REFERENCES institutional_identities(id),
  CONSTRAINT fk_shared_document_upload_user FOREIGN KEY (uploaded_by) REFERENCES users(id),
  CONSTRAINT fk_shared_document_review_user FOREIGN KEY (reviewed_by) REFERENCES users(id),
  CONSTRAINT fk_shared_document_faculty_user FOREIGN KEY (faculty_user_id) REFERENCES users(id),
  CONSTRAINT fk_shared_document_previous FOREIGN KEY (replaces_id) REFERENCES shared_documents(id) ON DELETE SET NULL,
  KEY ix_shared_document_status (status, uploaded_at, id),
  KEY ix_shared_document_draft_type (draft_id, category, status),
  KEY ix_shared_document_application_type (application_id, category, status),
  KEY ix_shared_document_student_type (student_id, category, status)
) ENGINE=InnoDB;
