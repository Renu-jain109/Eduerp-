-- Fresh-install schema for databases where subjects and course_subjects do not exist.
-- Inspect both tables before execution. Do not combine with 008, 009, 010 or 011.
CREATE TABLE subjects (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 code VARCHAR(30) NOT NULL UNIQUE,
 name VARCHAR(150) NOT NULL,
 department_id BIGINT UNSIGNED NOT NULL,
 description TEXT NULL,
 credits DECIMAL(4,1) NOT NULL,
 subject_type ENUM('theory','practical','theory_practical') NOT NULL,
 status ENUM('active','inactive') NOT NULL DEFAULT 'active',
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 KEY ix_subjects_department (department_id), KEY ix_subjects_status (status),
 CONSTRAINT fk_subjects_department_v2 FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
CREATE TABLE course_subjects (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 course_id BIGINT UNSIGNED NOT NULL,
 semester_id BIGINT UNSIGNED NOT NULL,
 subject_id BIGINT UNSIGNED NOT NULL,
 is_elective TINYINT(1) NOT NULL DEFAULT 0,
 status ENUM('active','inactive') NOT NULL DEFAULT 'active',
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 UNIQUE KEY uq_curriculum_mapping (course_id, semester_id, subject_id),
 CONSTRAINT fk_curriculum_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT,
 CONSTRAINT fk_curriculum_semester FOREIGN KEY (semester_id) REFERENCES semesters(id) ON DELETE RESTRICT,
 CONSTRAINT fk_curriculum_subject FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
