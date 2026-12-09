ALTER TABLE parents
  ADD COLUMN relationship_type ENUM('father', 'mother', 'guardian', 'other') NULL AFTER parent_id;
