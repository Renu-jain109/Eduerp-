-- Migration: Fix conflicting subjects schema and ensure full definition
-- This migration alters the existing `subjects` table to include all necessary columns
-- and adjusts column definitions to accommodate the detailed schema.

-- Increase code length if needed
ALTER TABLE subjects MODIFY code VARCHAR(30) NOT NULL UNIQUE;

-- Increase name length if needed
ALTER TABLE subjects MODIFY name VARCHAR(150) NOT NULL;

-- Add description column if it does not exist
ALTER TABLE subjects ADD COLUMN IF NOT EXISTS description TEXT NULL AFTER department_id;

-- Add credits column if it does not exist
ALTER TABLE subjects ADD COLUMN IF NOT EXISTS credits DECIMAL(4,1) NOT NULL DEFAULT 0 AFTER description;

-- Add subject_type column if it does not exist
ALTER TABLE subjects ADD COLUMN IF NOT EXISTS subject_type ENUM('theory','practical','theory_practical') NOT NULL DEFAULT 'theory' AFTER credits;

-- Ensure status column exists with proper definition
ALTER TABLE subjects MODIFY status ENUM('active','inactive') NOT NULL DEFAULT 'active';

-- Ensure indexes on department_id and status
CREATE INDEX IF NOT EXISTS ix_subjects_department ON subjects(department_id);
CREATE INDEX IF NOT EXISTS ix_subjects_status ON subjects(status);
