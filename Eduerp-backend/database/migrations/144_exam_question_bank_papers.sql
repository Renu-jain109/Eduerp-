-- Faculty Examinations: question bank, question papers and paper review history.   NOT APPLIED. Needs explicit approval.
--
-- Why: the schema has examinations / examination_schedules (official, Admin-managed) but no table for questions,
-- question papers or paper review. Nothing here duplicates an existing table.
-- Reuses: faculty, users, course_subjects, syllabus_units, syllabus_topics, examination_schedules.
-- Changes no existing table. Safe to run more than once (IF NOT EXISTS).
--
-- Preflight (each must hold):
--   SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()
--     AND table_name IN ('exam_questions','exam_question_papers','exam_paper_questions','exam_paper_events');   -- 0
--   SELECT column_type FROM information_schema.columns WHERE table_schema = DATABASE()
--     AND table_name IN ('faculty','users','course_subjects','syllabus_units','syllabus_topics','examination_schedules')
--     AND column_name = 'id';                                                                                     -- all bigint unsigned
-- Backup:   mysqldump --no-data <db> > schema_before_143.sql
-- Rollback (deletes all questions and papers):
--   DROP TABLE exam_paper_events; DROP TABLE exam_paper_questions; DROP TABLE exam_question_papers; DROP TABLE exam_questions;

-- 1. Questions. Private to the owning faculty member; scoped to one course subject (curriculum mapping).
CREATE TABLE IF NOT EXISTS exam_questions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  owner_faculty_id BIGINT UNSIGNED NOT NULL,
  course_subject_id BIGINT UNSIGNED NOT NULL,
  unit_id BIGINT UNSIGNED NULL,
  topic_id BIGINT UNSIGNED NULL,
  question_type ENUM('mcq','true_false','short_answer','long_answer','practical') NOT NULL,
  question_text TEXT NOT NULL,
  options JSON NULL,                       -- MCQ only: array of 2..6 option strings
  answer_key TEXT NULL,                    -- confidential: MCQ option index, 'true'/'false', or marking guide
  guidance TEXT NULL,                      -- evaluation guidance, confidential
  marks DECIMAL(6,2) NOT NULL,
  difficulty ENUM('easy','medium','hard') NOT NULL DEFAULT 'medium',
  status ENUM('draft','ready','locked','archived') NOT NULL DEFAULT 'draft',
  created_by BIGINT UNSIGNED NOT NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_eq_owner FOREIGN KEY (owner_faculty_id) REFERENCES faculty(id) ON DELETE RESTRICT,
  CONSTRAINT fk_eq_course_subject FOREIGN KEY (course_subject_id) REFERENCES course_subjects(id) ON DELETE RESTRICT,
  CONSTRAINT fk_eq_unit FOREIGN KEY (unit_id) REFERENCES syllabus_units(id) ON DELETE SET NULL,
  CONSTRAINT fk_eq_topic FOREIGN KEY (topic_id) REFERENCES syllabus_topics(id) ON DELETE SET NULL,
  CONSTRAINT fk_eq_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_eq_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_eq_marks CHECK (marks > 0 AND marks <= 100),
  INDEX ix_eq_owner_subject (owner_faculty_id, course_subject_id, status),
  INDEX ix_eq_unit (unit_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Question papers. One per (official exam schedule, faculty). Marks and duration come from the schedule.
CREATE TABLE IF NOT EXISTS exam_question_papers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  schedule_id BIGINT UNSIGNED NOT NULL,
  owner_faculty_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(200) NOT NULL,
  instructions TEXT NULL,
  status ENUM('draft','submitted','under_review','changes_requested','approved','archived') NOT NULL DEFAULT 'draft',
  reviewer_comment VARCHAR(1000) NULL,
  version SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  submitted_at DATETIME NULL,
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_eqp_schedule_owner (schedule_id, owner_faculty_id),
  CONSTRAINT fk_eqp_schedule FOREIGN KEY (schedule_id) REFERENCES examination_schedules(id) ON DELETE RESTRICT,
  CONSTRAINT fk_eqp_owner FOREIGN KEY (owner_faculty_id) REFERENCES faculty(id) ON DELETE RESTRICT,
  CONSTRAINT fk_eqp_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_eqp_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
  INDEX ix_eqp_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Questions inside a paper. The primary key prevents the same question twice in one paper.
CREATE TABLE IF NOT EXISTS exam_paper_questions (
  paper_id BIGINT UNSIGNED NOT NULL,
  question_id BIGINT UNSIGNED NOT NULL,
  section_label VARCHAR(40) NOT NULL DEFAULT 'Section A',
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  PRIMARY KEY (paper_id, question_id),
  CONSTRAINT fk_epq_paper FOREIGN KEY (paper_id) REFERENCES exam_question_papers(id) ON DELETE CASCADE,
  CONSTRAINT fk_epq_question FOREIGN KEY (question_id) REFERENCES exam_questions(id) ON DELETE RESTRICT,
  INDEX ix_epq_question (question_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Paper history: creation, edits, submission and review decisions.
CREATE TABLE IF NOT EXISTS exam_paper_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  paper_id BIGINT UNSIGNED NOT NULL,
  action ENUM('created','updated','submitted','review_started','changes_requested','approved','archived') NOT NULL,
  from_status VARCHAR(30) NULL,
  to_status VARCHAR(30) NULL,
  comment VARCHAR(1000) NULL,
  performed_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_epe_paper FOREIGN KEY (paper_id) REFERENCES exam_question_papers(id) ON DELETE CASCADE,
  CONSTRAINT fk_epe_by FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE RESTRICT,
  INDEX ix_epe_paper (paper_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
