-- Preflight: resolve any duplicates before running; do not run existing migrations again.
-- SELECT name, course_id, academic_year_id, semester_id, COUNT(*) FROM sections GROUP BY name, course_id, academic_year_id, semester_id HAVING COUNT(*) > 1;
-- SELECT name, section_id, COUNT(*) FROM batches GROUP BY name, section_id HAVING COUNT(*) > 1;
ALTER TABLE sections ADD CONSTRAINT uq_sections_scope UNIQUE (name, course_id, academic_year_id, semester_id);
ALTER TABLE batches ADD CONSTRAINT uq_batches_section_name UNIQUE (name, section_id);
