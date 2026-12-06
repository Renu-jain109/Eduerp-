-- Fresh-install faculty profile linked to institutional identities, not user accounts.
-- Inspect whether faculty already exists before execution. Do not combine with 009 or 012.
CREATE TABLE faculty (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 identity_id BIGINT UNSIGNED NOT NULL UNIQUE,
 faculty_code VARCHAR(50) NOT NULL UNIQUE,
 department_id BIGINT UNSIGNED NOT NULL,
 designation VARCHAR(100) NOT NULL,
 qualification VARCHAR(150) NOT NULL,
 joining_date DATE NOT NULL,
 employment_status ENUM('active','on_leave','resigned','inactive') NOT NULL DEFAULT 'active',
 status ENUM('active','inactive') NOT NULL DEFAULT 'active',
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 KEY ix_faculty_department (department_id), KEY ix_faculty_status (status),
 CONSTRAINT fk_faculty_identity_v2 FOREIGN KEY (identity_id) REFERENCES institutional_identities(id) ON DELETE RESTRICT,
 CONSTRAINT fk_faculty_department_v2 FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
