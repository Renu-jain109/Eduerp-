-- Roles & Permissions module. NOT executed automatically: needs explicit approval before running on the live database.
-- The existing `roles` table (admin/student/faculty/parent) stays untouched; access_roles links to it for system roles.

CREATE TABLE IF NOT EXISTS access_roles (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  description VARCHAR(500) NULL,
  scope ENUM('system_wide','academic','student','operations','examination') NOT NULL DEFAULT 'operations',
  status ENUM('active','inactive') NOT NULL DEFAULT 'active',
  auth_role_id TINYINT UNSIGNED NULL,
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_access_roles_name (name),
  UNIQUE KEY uq_access_roles_auth_role (auth_role_id),
  INDEX ix_access_roles_status_scope (status, scope),
  CONSTRAINT fk_access_roles_auth_role FOREIGN KEY (auth_role_id) REFERENCES roles(id) ON DELETE RESTRICT,
  CONSTRAINT fk_access_roles_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_access_roles_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS access_permission_groups (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(60) NOT NULL,
  name VARCHAR(100) NOT NULL,
  category VARCHAR(60) NOT NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  UNIQUE KEY uq_access_groups_code (code),
  INDEX ix_access_groups_category (category, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS access_role_permissions (
  role_id BIGINT UNSIGNED NOT NULL,
  group_id BIGINT UNSIGNED NOT NULL,
  can_view BOOLEAN NOT NULL DEFAULT FALSE,
  can_create BOOLEAN NOT NULL DEFAULT FALSE,
  can_edit BOOLEAN NOT NULL DEFAULT FALSE,
  can_delete BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (role_id, group_id),
  CONSTRAINT fk_arp_role FOREIGN KEY (role_id) REFERENCES access_roles(id) ON DELETE CASCADE,
  CONSTRAINT fk_arp_group FOREIGN KEY (group_id) REFERENCES access_permission_groups(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS access_role_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  role_id BIGINT UNSIGNED NULL,
  role_name VARCHAR(80) NOT NULL,
  action ENUM('created','updated','permissions_updated','activated','deactivated') NOT NULL,
  description VARCHAR(255) NOT NULL,
  performed_by BIGINT UNSIGNED NULL,
  performer_name VARCHAR(150) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX ix_are_created (created_at),
  CONSTRAINT fk_are_role FOREIGN KEY (role_id) REFERENCES access_roles(id) ON DELETE SET NULL,
  CONSTRAINT fk_are_user FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Reference catalogue: one permission group per module in the admin sidebar.
INSERT INTO access_permission_groups (code, name, category, sort_order) VALUES
  ('dashboard', 'Dashboard', 'Overview', 10),
  ('recent_activity', 'Recent Activity', 'Overview', 20),
  ('academic_years', 'Academic Years', 'Academic Management', 30),
  ('academic_calendar', 'Academic Calendar', 'Academic Management', 40),
  ('departments', 'Departments', 'Academic Management', 50),
  ('courses', 'Courses & Programs', 'Academic Management', 60),
  ('semesters', 'Semesters', 'Academic Management', 70),
  ('sections_batches', 'Sections & Batches', 'Academic Management', 80),
  ('subjects', 'Subjects', 'Academic Management', 90),
  ('students', 'Students', 'People Management', 100),
  ('faculty', 'Faculty', 'People Management', 110),
  ('parents', 'Parents', 'People Management', 120),
  ('designations', 'Designations', 'People Management', 130),
  ('user_accounts', 'User Accounts', 'People Management', 140),
  ('attendance', 'Attendance', 'Academic Operations', 150),
  ('timetable', 'Timetable', 'Academic Operations', 160),
  ('examinations', 'Examinations', 'Academic Operations', 170),
  ('results', 'Results & Grades', 'Academic Operations', 180),
  ('internal_assessment', 'Internal Assessment', 'Academic Operations', 190),
  ('student_performance', 'Student Performance', 'Academic Operations', 200),
  ('syllabus', 'Syllabus', 'Academic Operations', 210),
  ('notices', 'Notices', 'Communication', 220),
  ('documents', 'Document Management', 'Communication', 230),
  ('roles_permissions', 'Roles & Permissions', 'System Settings', 240),
  ('system_settings', 'System Settings', 'System Settings', 250),
  ('activity_log', 'Audit Log', 'System Settings', 260)
ON DUPLICATE KEY UPDATE name = VALUES(name), category = VALUES(category), sort_order = VALUES(sort_order);

-- System roles mirror the four login roles that already exist. Users assigned are counted from institutional_identities.
INSERT INTO access_roles (name, description, scope, auth_role_id)
SELECT 'Administrator', 'Full system access with complete administrative control.', 'system_wide', id FROM roles WHERE name = 'admin'
ON DUPLICATE KEY UPDATE auth_role_id = VALUES(auth_role_id);
INSERT INTO access_roles (name, description, scope, auth_role_id)
SELECT 'Faculty', 'Access to academic, student and assessment modules.', 'academic', id FROM roles WHERE name = 'faculty'
ON DUPLICATE KEY UPDATE auth_role_id = VALUES(auth_role_id);
INSERT INTO access_roles (name, description, scope, auth_role_id)
SELECT 'Student', 'Access to academic records, course materials and personal services.', 'student', id FROM roles WHERE name = 'student'
ON DUPLICATE KEY UPDATE auth_role_id = VALUES(auth_role_id);
INSERT INTO access_roles (name, description, scope, auth_role_id)
SELECT 'Parent', 'Access to linked student progress and notices.', 'student', id FROM roles WHERE name = 'parent'
ON DUPLICATE KEY UPDATE auth_role_id = VALUES(auth_role_id);

-- The Administrator starts with every permission. All other roles start with none and are configured in the module.
INSERT IGNORE INTO access_role_permissions (role_id, group_id, can_view, can_create, can_edit, can_delete)
SELECT r.id, g.id, TRUE, TRUE, TRUE, TRUE FROM access_roles r CROSS JOIN access_permission_groups g WHERE r.auth_role_id = (SELECT id FROM roles WHERE name = 'admin');
