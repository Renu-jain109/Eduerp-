CREATE TABLE grading_scales (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description TEXT NULL,
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE grade_bands (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scale_id BIGINT UNSIGNED NOT NULL,
  grade_letter VARCHAR(5) NOT NULL,
  min_percentage DECIMAL(5,2) NOT NULL,
  max_percentage DECIMAL(5,2) NOT NULL,
  grade_points DECIMAL(4,2) NOT NULL,
  is_pass TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE (scale_id, grade_letter),
  UNIQUE (scale_id, min_percentage),
  FOREIGN KEY (scale_id) REFERENCES grading_scales(id),
  CHECK (min_percentage >= 0 AND max_percentage <= 100),
  CHECK (min_percentage < max_percentage),
  CHECK (grade_points >= 0)
);

INSERT INTO grading_scales (name, is_default, is_active) VALUES ('10-Point Scale', 1, 1);
INSERT INTO grade_bands (scale_id, grade_letter, min_percentage, max_percentage, grade_points, is_pass) VALUES
  (1, 'O',  90, 100, 10.0, 1),
  (1, 'A+', 80,  90,  9.0, 1),
  (1, 'A',  70,  80,  8.0, 1),
  (1, 'B+', 60,  70,  7.0, 1),
  (1, 'B',  55,  60,  6.0, 1),
  (1, 'C',  50,  55,  5.0, 1),
  (1, 'P',  45,  50,  4.0, 1),
  (1, 'F',   0,  45,  0.0, 0);
