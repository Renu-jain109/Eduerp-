-- Designations master and non-destructive faculty linkage.
-- Run once, during a maintenance window, after backing up the database.
-- MySQL DDL implicitly commits: a failed run may require manual inspection
-- before retrying. The existing faculty.designation column is retained.
CREATE TABLE designations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(50) NOT NULL,
  name VARCHAR(100) NOT NULL,
  category VARCHAR(50) NOT NULL DEFAULT 'unclassified',
  hierarchy_rank INT UNSIGNED NULL,
  academic_level VARCHAR(100) NULL,
  description TEXT NULL,
  status ENUM('active','inactive') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_designations_code (code),
  UNIQUE KEY uq_designations_name (name),
  KEY ix_designations_status_category (status, category),
  KEY ix_designations_hierarchy (hierarchy_rank)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE faculty
  ADD COLUMN designation_id BIGINT UNSIGNED NULL,
  ADD KEY ix_faculty_designation (designation_id),
  ADD CONSTRAINT fk_faculty_designation FOREIGN KEY (designation_id)
    REFERENCES designations(id) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Preserve existing academic text as unclassified records for an administrator
-- to review. Codes are deterministic and based on the first faculty ID.
-- Known administrative titles are deliberately left in the legacy text column
-- without a designation link; they do not identify an academic appointment.
INSERT INTO designations (code, name, category)
SELECT CONCAT('LEGACY-', MIN(id)), MIN(TRIM(designation)), 'unclassified'
FROM faculty
WHERE TRIM(designation) <> ''
  AND LOWER(TRIM(designation)) NOT IN
    ('hod', 'head of department', 'head of the department', 'dean',
     'program coordinator', 'programme coordinator', 'academic coordinator')
GROUP BY TRIM(designation) COLLATE utf8mb4_unicode_ci;

UPDATE faculty f
JOIN designations d ON d.name = TRIM(f.designation) COLLATE utf8mb4_unicode_ci
SET f.designation_id = d.id;

-- Review remaining unlinked legacy values before enforcing a mandatory link:
-- SELECT id, faculty_code, designation FROM faculty WHERE designation_id IS NULL;
