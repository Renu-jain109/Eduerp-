CREATE TABLE IF NOT EXISTS roles (
  id TINYINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(20) NOT NULL UNIQUE
) ENGINE=InnoDB;
INSERT INTO roles (name) VALUES ('admin'), ('student'), ('faculty'), ('parent')
ON DUPLICATE KEY UPDATE name = VALUES(name);

CREATE TABLE IF NOT EXISTS institutional_identities (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  role_id TINYINT UNSIGNED NOT NULL,
  institutional_id VARCHAR(100) NULL,
  email VARCHAR(254) NULL,
  mobile VARCHAR(30) NULL,
  full_name VARCHAR(200) NOT NULL,
  status ENUM('active','inactive') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_identity_role_id (role_id, institutional_id),
  UNIQUE KEY uq_identity_role_email (role_id, email),
  UNIQUE KEY uq_identity_role_mobile (role_id, mobile),
  CONSTRAINT fk_identity_role FOREIGN KEY (role_id) REFERENCES roles(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS parent_student_relationships (
  parent_identity_id BIGINT UNSIGNED NOT NULL,
  student_identity_id BIGINT UNSIGNED NOT NULL,
  verified_at DATETIME NULL,
  PRIMARY KEY (parent_identity_id, student_identity_id),
  CONSTRAINT fk_relationship_parent FOREIGN KEY (parent_identity_id) REFERENCES institutional_identities(id),
  CONSTRAINT fk_relationship_student FOREIGN KEY (student_identity_id) REFERENCES institutional_identities(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  identity_id BIGINT UNSIGNED NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  status ENUM('active','suspended','disabled') NOT NULL DEFAULT 'active',
  activated_at DATETIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_identity FOREIGN KEY (identity_id) REFERENCES institutional_identities(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS activation_codes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  identity_id BIGINT UNSIGNED NOT NULL,
  code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX ix_activation_identity (identity_id),
  CONSTRAINT fk_activation_identity FOREIGN KEY (identity_id) REFERENCES institutional_identities(id)
) ENGINE=InnoDB;
