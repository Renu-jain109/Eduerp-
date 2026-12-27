-- PROPOSED ONLY: do not include in automatic migration runs. Obtain separate approval.
-- Follow project-documentation/PARENT_PORTAL_CLEANUP.md before running.
-- This preserves all rows and keeps role, identity, notice and permission history.
-- MySQL DDL commits implicitly. Stop writes and rehearse against a restored copy.

DELIMITER //
CREATE PROCEDURE preflight_141_parent_archive()
BEGIN
  IF (SELECT COUNT(*) FROM information_schema.tables
      WHERE table_schema=DATABASE() AND table_name IN ('parents','parent_student_relationships') AND table_type='BASE TABLE') <> 2
    OR (SELECT COUNT(*) FROM information_schema.tables
      WHERE table_schema=DATABASE() AND table_name IN ('archive_141_parents','archive_141_parent_student_relationships')) <> 0
    OR (SELECT COUNT(*) FROM information_schema.columns
      WHERE table_schema=DATABASE() AND table_name='shared_documents' AND column_name='share_with_parent') <> 1
    OR (SELECT COUNT(*) FROM information_schema.columns
      WHERE table_schema=DATABASE() AND table_name='shared_documents' AND column_name='legacy_share_with_parent') <> 0
    OR (SELECT COUNT(*) FROM information_schema.key_column_usage
      WHERE table_schema=DATABASE() AND referenced_table_name IN ('parents','parent_student_relationships')) <> 0
  THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Migration 141 preflight failed; inspect schema and dependencies.';
  END IF;
END//
CALL preflight_141_parent_archive()//
DROP PROCEDURE preflight_141_parent_archive//
DELIMITER ;

RENAME TABLE parents TO archive_141_parents,
  parent_student_relationships TO archive_141_parent_student_relationships;
ALTER TABLE shared_documents RENAME COLUMN share_with_parent TO legacy_share_with_parent;
