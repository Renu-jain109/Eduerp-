CREATE TABLE IF NOT EXISTS timetable_entries (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  allocation_id BIGINT UNSIGNED NOT NULL,
  weekday TINYINT UNSIGNED NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  room VARCHAR(120) NOT NULL,
  session_type ENUM('theory','practical') NOT NULL,
  notes VARCHAR(500) NULL,
  status ENUM('active','inactive') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_timetable_slot (status, weekday, start_time, end_time),
  KEY idx_timetable_allocation (allocation_id),
  CONSTRAINT fk_timetable_allocation FOREIGN KEY (allocation_id) REFERENCES subject_allocations(id)
) ENGINE=InnoDB;
