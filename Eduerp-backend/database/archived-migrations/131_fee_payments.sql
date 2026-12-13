-- NOT APPLIED. Requires approval before running against the shared database.
-- Backward compatible: creates two new tables only. No existing table is altered.
-- fee_payments holds one row per payment attempt. Amount, student and payment date are never edited after creation;
-- corrections go through refund or a new receipt, and every change is written to fee_payment_events.
CREATE TABLE fee_payments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  receipt_no VARCHAR(20) NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  payment_mode ENUM('cash','cheque','card','upi','net_banking','bank_transfer') NOT NULL,
  reference_no VARCHAR(60) NULL,
  paid_at DATETIME NOT NULL,
  status ENUM('successful','failed','refunded') NOT NULL DEFAULT 'successful',
  remarks VARCHAR(500) NULL,
  refunded_at DATETIME NULL,
  refund_reason VARCHAR(500) NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  updated_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_fee_payment_receipt (receipt_no),
  KEY ix_fee_payment_student (student_id),
  KEY ix_fee_payment_paid_at (paid_at),
  KEY ix_fee_payment_status (status, paid_at),
  KEY ix_fee_payment_year (academic_year_id),
  CONSTRAINT ck_fee_payment_amount CHECK (amount > 0),
  CONSTRAINT fk_fee_payment_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fee_payment_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fee_payment_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fee_payment_updater FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE fee_payment_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  payment_id BIGINT UNSIGNED NOT NULL,
  action ENUM('created','updated','refunded') NOT NULL,
  from_status VARCHAR(20) NULL,
  to_status VARCHAR(20) NULL,
  note VARCHAR(500) NULL,
  changed_by BIGINT UNSIGNED NOT NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_fee_event_payment (payment_id),
  CONSTRAINT fk_fee_event_payment FOREIGN KEY (payment_id) REFERENCES fee_payments(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fee_event_user FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
