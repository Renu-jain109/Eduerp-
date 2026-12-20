-- DRAFT ONLY: the application does not yet use these mappings. Do not deploy alone.
-- Additive scope mapping for assignments and study materials.
-- Do not infer scope or ownership for existing records: an empty mapping is intentional.
-- Apply only after backup, schema preflight and validation on an isolated QA database.
-- The application must fail closed for records that have no verified mapping.

CREATE TABLE IF NOT EXISTS assignment_allocations (
  assignment_id BIGINT UNSIGNED NOT NULL,
  allocation_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (assignment_id, allocation_id),
  KEY idx_assignment_allocations_allocation (allocation_id),
  CONSTRAINT fk_assignment_scope_assignment FOREIGN KEY (assignment_id)
    REFERENCES assignments(id) ON DELETE RESTRICT,
  CONSTRAINT fk_assignment_scope_allocation FOREIGN KEY (allocation_id)
    REFERENCES subject_allocations(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS study_material_allocations (
  material_id BIGINT UNSIGNED NOT NULL,
  allocation_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (material_id, allocation_id),
  KEY idx_material_allocations_allocation (allocation_id),
  CONSTRAINT fk_material_scope_material FOREIGN KEY (material_id)
    REFERENCES study_materials(id) ON DELETE RESTRICT,
  CONSTRAINT fk_material_scope_allocation FOREIGN KEY (allocation_id)
    REFERENCES subject_allocations(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
