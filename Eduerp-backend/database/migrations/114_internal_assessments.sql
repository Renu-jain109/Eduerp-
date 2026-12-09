CREATE TABLE internal_assessment_configs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  subject_allocation_id BIGINT UNSIGNED NOT NULL,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(150) NOT NULL,
  description TEXT NULL,
  total_weightage DECIMAL(5,2) NOT NULL DEFAULT 100.00,
  status ENUM('draft','published','locked') NOT NULL DEFAULT 'draft',
  created_by BIGINT UNSIGNED NOT NULL,
  published_at DATETIME NULL,
  locked_at DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE (subject_allocation_id, academic_year_id),
  FOREIGN KEY (subject_allocation_id) REFERENCES subject_allocations(id),
  FOREIGN KEY (academic_year_id) REFERENCES academic_years(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE assessment_components (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  config_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(100) NOT NULL,
  component_type ENUM('quiz','class_test','assignment','practical','other') NOT NULL,
  max_marks DECIMAL(6,2) NOT NULL,
  weightage DECIMAL(5,2) NOT NULL,
  passing_marks DECIMAL(6,2) NOT NULL DEFAULT 0,
  is_optional TINYINT(1) NOT NULL DEFAULT 0,
  sequence INT UNSIGNED NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (config_id, name),
  FOREIGN KEY (config_id) REFERENCES internal_assessment_configs(id),
  CHECK (max_marks > 0),
  CHECK (weightage > 0 AND weightage <= 100),
  CHECK (passing_marks >= 0 AND passing_marks <= max_marks)
);

CREATE TABLE assessment_marks (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  component_id BIGINT UNSIGNED NOT NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  marks_obtained DECIMAL(6,2) NULL,
  status ENUM('absent','exempted','present') NOT NULL DEFAULT 'present',
  entered_by BIGINT UNSIGNED NULL,
  entered_at DATETIME NULL,
  approved_by BIGINT UNSIGNED NULL,
  approved_at DATETIME NULL,
  locked_at DATETIME NULL,
  remarks VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE (component_id, student_id),
  FOREIGN KEY (component_id) REFERENCES assessment_components(id),
  FOREIGN KEY (student_id) REFERENCES students(id),
  FOREIGN KEY (entered_by) REFERENCES users(id),
  FOREIGN KEY (approved_by) REFERENCES users(id),
  CHECK (marks_obtained IS NULL OR marks_obtained >= 0)
);
