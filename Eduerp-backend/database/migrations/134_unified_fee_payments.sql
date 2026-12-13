-- Unified finance ledger. Apply only after explicit approval and a fresh backup.
-- Verified on an isolated schema-only copy of the 99 current eduerp_db tables.
-- Preconditions: migration 132 tables exist; fee_dues, fee_payments, fee_events
-- and fee_payment_events are absent. Do not apply legacy migrations 128 or 131.
-- MySQL DDL is not atomic: a failure may leave some newly created tables behind.
-- Stop and inspect the schema after any error; do not rerun blindly.
-- This creates new tables only; it does not migrate existing finance records.
CREATE TABLE fee_dues (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  structure_id BIGINT UNSIGNED NULL,
  title VARCHAR(150) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  amount_paid DECIMAL(12,2) NOT NULL DEFAULT 0,
  due_date DATE NOT NULL,
  note VARCHAR(500) NULL,
  status ENUM('open','cancelled') NOT NULL DEFAULT 'open',
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ufd_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ufd_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ufd_structure FOREIGN KEY (structure_id) REFERENCES fee_structures(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ufd_created FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_ufd_updated FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_ufd_amount CHECK (amount > 0 AND amount_paid >= 0 AND amount_paid <= amount),
  INDEX ix_ufd_student_status (student_id,status), INDEX ix_ufd_year_status (academic_year_id,status),
  UNIQUE KEY uq_ufd_student_structure (student_id,structure_id),
  INDEX ix_ufd_structure (structure_id), INDEX ix_ufd_due (status,due_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE fee_payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  due_id BIGINT UNSIGNED NOT NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  receipt_no VARCHAR(30) NULL,
  idempotency_key CHAR(36) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  mode ENUM('cash','upi','card','bank_transfer','cheque','net_banking') NOT NULL,
  reference_no VARCHAR(80) NULL,
  paid_at DATETIME NOT NULL,
  note VARCHAR(500) NULL,
  outcome ENUM('paid','partial') NULL,
  status ENUM('received','failed','reversed','refunded') NOT NULL DEFAULT 'received',
  successful_reference VARCHAR(80) GENERATED ALWAYS AS (IF(status = 'failed', NULL, reference_no)) STORED,
  reversed_at DATETIME NULL,
  reversal_reason VARCHAR(500) NULL,
  reconciled_at DATETIME NULL,
  reconciled_by BIGINT UNSIGNED NULL,
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ufp_due FOREIGN KEY (due_id) REFERENCES fee_dues(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ufp_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ufp_reconciled FOREIGN KEY (reconciled_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_ufp_created FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_ufp_updated FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_ufp_amount CHECK (amount > 0),
  UNIQUE KEY uq_ufp_receipt (receipt_no), UNIQUE KEY uq_ufp_idempotency (idempotency_key),
  UNIQUE KEY uq_ufp_mode_reference (mode,successful_reference),
  INDEX ix_ufp_due (due_id), INDEX ix_ufp_student (student_id), INDEX ix_ufp_paid (paid_at),
  INDEX ix_ufp_status_mode (status,mode), INDEX ix_ufp_reconciled (reconciled_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE fee_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  payment_id BIGINT UNSIGNED NULL,
  due_id BIGINT UNSIGNED NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  action ENUM('payment_received','payment_failed','payment_updated','payment_reversed','payment_refunded','reconciled','unreconciled','due_created','due_updated','due_cancelled') NOT NULL,
  amount DECIMAL(12,2) NULL,
  description VARCHAR(255) NOT NULL,
  performed_by BIGINT UNSIGNED NULL,
  performer_name VARCHAR(150) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ufe_payment FOREIGN KEY (payment_id) REFERENCES fee_payments(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ufe_due FOREIGN KEY (due_id) REFERENCES fee_dues(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ufe_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ufe_actor FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX ix_ufe_created (created_at), INDEX ix_ufe_payment (payment_id), INDEX ix_ufe_student (student_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
