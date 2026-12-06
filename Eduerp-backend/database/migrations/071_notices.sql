-- Migration: notices
-- Notices & Announcements authored by administrators.

CREATE TABLE IF NOT EXISTS notices (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  description TEXT NOT NULL,
  audience ENUM('all','students','faculty','parents') NOT NULL DEFAULT 'all',
  priority ENUM('normal','important','urgent') NOT NULL DEFAULT 'normal',
  publish_date DATE NOT NULL,
  status ENUM('draft','published','archived') NOT NULL DEFAULT 'draft',
  created_by BIGINT UNSIGNED NOT NULL,
  creator_name VARCHAR(200) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX ix_notices_status   (status),
  INDEX ix_notices_audience (audience),
  INDEX ix_notices_publish  (publish_date DESC),
  CONSTRAINT fk_notices_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
