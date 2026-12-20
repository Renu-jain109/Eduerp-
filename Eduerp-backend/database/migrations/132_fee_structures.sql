-- Fee Structure (admin side): fee categories with rules, fee structures, scheduled amount revisions and an event trail.
-- NOT executed automatically. Run it only after approval, with a MySQL user that has CREATE rights.
-- Safe to run more than once (IF NOT EXISTS / INSERT IGNORE). It does not change or read any existing table.
-- Depends on: courses, academic_years, users (all already exist). Table names are prefixed so they cannot clash with
-- the Fee Collection tables (fee_dues, fee_payments, fee_events).

CREATE TABLE IF NOT EXISTS fee_categories (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  description VARCHAR(300) NULL,
  icon VARCHAR(40) NOT NULL DEFAULT 'payments',
  -- Category rules, enforced by the application when a structure is saved or activated.
  requires_program TINYINT(1) NOT NULL DEFAULT 1,
  allow_multiple_active TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('active','inactive') NOT NULL DEFAULT 'active',
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_fee_category_name (name),
  CONSTRAINT fk_fee_category_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_fee_category_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fee_structures (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  category_id BIGINT UNSIGNED NOT NULL,
  -- NULL means the structure applies to every program.
  course_id BIGINT UNSIGNED NULL,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  -- The amount when the structure starts. Later changes are stored as revisions, so this never changes.
  amount DECIMAL(12,2) NOT NULL,
  description VARCHAR(500) NULL,
  status ENUM('draft','active','archived') NOT NULL DEFAULT 'draft',
  effective_from DATE NOT NULL,
  -- Archived structures give up their name, so a new one may reuse it.
  live_flag TINYINT GENERATED ALWAYS AS (IF(status = 'archived', NULL, 1)) STORED,
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_fee_structure_category FOREIGN KEY (category_id) REFERENCES fee_categories(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fee_structure_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fee_structure_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fee_structure_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_fee_structure_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_fee_structure_amount CHECK (amount > 0),
  UNIQUE KEY uq_fee_structure_live_name (academic_year_id, name, live_flag),
  INDEX ix_fee_structure_status_year (status, academic_year_id),
  INDEX ix_fee_structure_category (category_id, academic_year_id, status),
  INDEX ix_fee_structure_course (course_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fee_structure_revisions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  structure_id BIGINT UNSIGNED NOT NULL,
  previous_amount DECIMAL(12,2) NOT NULL,
  new_amount DECIMAL(12,2) NOT NULL,
  effective_from DATE NOT NULL,
  reason VARCHAR(300) NOT NULL,
  -- "Upcoming" and "applied" are not stored. They follow from effective_from and today's date.
  status ENUM('scheduled','cancelled') NOT NULL DEFAULT 'scheduled',
  cancelled_at TIMESTAMP NULL,
  cancelled_by BIGINT UNSIGNED NULL,
  live_flag TINYINT GENERATED ALWAYS AS (IF(status = 'cancelled', NULL, 1)) STORED,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_fee_revision_structure FOREIGN KEY (structure_id) REFERENCES fee_structures(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fee_revision_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_fee_revision_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_fee_revision_amounts CHECK (previous_amount > 0 AND new_amount > 0),
  UNIQUE KEY uq_fee_revision_live_date (structure_id, effective_from, live_flag),
  INDEX ix_fee_revision_date_status (effective_from, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fee_structure_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  structure_id BIGINT UNSIGNED NOT NULL,
  action ENUM('created','updated','activated','archived','restored','revision_scheduled','revision_cancelled') NOT NULL,
  note VARCHAR(500) NULL,
  performed_by BIGINT UNSIGNED NULL,
  performer_name VARCHAR(200) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_fee_structure_event_structure FOREIGN KEY (structure_id) REFERENCES fee_structures(id) ON DELETE CASCADE,
  CONSTRAINT fk_fee_structure_event_user FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX ix_fee_structure_event_structure (structure_id),
  INDEX ix_fee_structure_event_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Starting fee categories. These are settings, not sample fee data. Edit, add or switch them off in the Category Rules tab.
INSERT IGNORE INTO fee_categories (name, description, icon, requires_program, allow_multiple_active) VALUES
  ('Tuition', 'Teaching fee for a program.', 'school', 1, 0),
  ('Academic', 'Academic and examination fees for a program.', 'menu_book', 1, 0),
  ('Hostel', 'Hostel accommodation plans.', 'bed', 0, 1),
  ('Transport', 'Transport routes and zones.', 'directions_bus', 0, 1);
