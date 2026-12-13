-- Fee Collection: student fee dues, the payments collected against them, and an event log.
-- NOT executed automatically. Run it only after approval, with a MySQL user that has CREATE rights.
-- Safe to run more than once (IF NOT EXISTS). It does not change or read any existing table.
-- Depends on: students, academic_years, users (all already exist).

CREATE TABLE IF NOT EXISTS fee_dues (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(150) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  -- Kept in step with fee_payments inside the same transaction: the sum of payments that are not reversed.
  amount_paid DECIMAL(12,2) NOT NULL DEFAULT 0,
  due_date DATE NOT NULL,
  note VARCHAR(500) NULL,
  -- "Overdue" and "Partial" are not stored. They are worked out from due_date, amount and amount_paid.
  status ENUM('open','cancelled') NOT NULL DEFAULT 'open',
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_fd_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fd_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fd_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_fd_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_fd_amount CHECK (amount > 0),
  CONSTRAINT ck_fd_paid CHECK (amount_paid >= 0 AND amount_paid <= amount),
  INDEX ix_fd_student_status (student_id, status),
  INDEX ix_fd_year_status (academic_year_id, status),
  INDEX ix_fd_status_due (status, due_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fee_payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  due_id BIGINT UNSIGNED NOT NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  receipt_no VARCHAR(30) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  mode ENUM('cash','upi','card','bank_transfer','cheque') NOT NULL,
  reference_no VARCHAR(80) NULL,
  paid_at DATETIME NOT NULL,
  note VARCHAR(500) NULL,
  -- Whether this payment cleared the due or left a balance, as it stood when the payment was taken.
  outcome ENUM('paid','partial') NOT NULL,
  status ENUM('received','reversed') NOT NULL DEFAULT 'received',
  reversed_at DATETIME NULL,
  reversal_reason VARCHAR(255) NULL,
  reconciled_at DATETIME NULL,
  reconciled_by BIGINT UNSIGNED NULL,
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_fp_due FOREIGN KEY (due_id) REFERENCES fee_dues(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fp_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fp_reconciled_by FOREIGN KEY (reconciled_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_fp_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_fp_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_fp_amount CHECK (amount > 0),
  UNIQUE KEY uq_fp_receipt (receipt_no),
  INDEX ix_fp_due (due_id),
  INDEX ix_fp_student (student_id),
  INDEX ix_fp_paid_at (paid_at),
  INDEX ix_fp_status_mode (status, mode),
  INDEX ix_fp_reconciled (reconciled_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fee_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  payment_id BIGINT UNSIGNED NULL,
  due_id BIGINT UNSIGNED NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  action ENUM('payment_received','payment_updated','payment_reversed','reconciled','unreconciled','due_created','due_updated','due_cancelled') NOT NULL,
  amount DECIMAL(12,2) NULL,
  description VARCHAR(255) NOT NULL,
  performed_by BIGINT UNSIGNED NULL,
  performer_name VARCHAR(150) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_fe_payment FOREIGN KEY (payment_id) REFERENCES fee_payments(id) ON DELETE SET NULL,
  CONSTRAINT fk_fe_due FOREIGN KEY (due_id) REFERENCES fee_dues(id) ON DELETE SET NULL,
  CONSTRAINT fk_fe_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fe_user FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX ix_fe_created (created_at),
  INDEX ix_fe_payment (payment_id),
  INDEX ix_fe_student (student_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
