# Shared Documents deployment

## Migration order and dependencies

The complete SQL is in [101_shared_documents.sql](../Eduerp-backend/database/migrations/101_shared_documents.sql). It adds `document_drafts` and `shared_documents`. It does not alter the student, guardian, applicant, or audit tables. The foreign keys use `users`, `institutional_identities`, `students`, and `student_admission_requests`. The application also reuses the activity log, Academic Progression, and the student detail columns from migrations 097 and 098.

1. [100_activity_log_event_metadata.sql](../Eduerp-backend/database/migrations/100_activity_log_event_metadata.sql) extends the existing `activity_log` table from migration 070. It retains the actor foreign key, permits an unknown actor, extends the action enum, and adds seven nullable metadata columns and three composite indexes. Historical metadata remains NULL. This enables failed sign-ins, authorization denials, and anonymous applicant upload events without exposing credentials.
2. [101_shared_documents.sql](../Eduerp-backend/database/migrations/101_shared_documents.sql) introduces the private document store. It depends on migration 099 for applicant records. The draft ownership check permits either a signed-in owner or a private applicant token. The document ownership check requires exactly one owner. Its nine foreign keys cover ownership, uploader and reviewer, faculty permission, and replacement. Unique keys protect storage identifiers and replacement history.
3. [102_student_enrollment_lifecycle.sql](../Eduerp-backend/database/migrations/102_student_enrollment_lifecycle.sql) extends the existing progression events from migration 096. It adds transfer and withdrawal actions, includes them in the existing unique source-period constraint, and checks the source and destination of lifecycle events. It adds no table. Apply this only with separate approval for the new enrollment workflow.

## Backup and deployment

1. Confirm the intended MySQL instance and schema and verify which changes are already present. Check migrations 070 and 095–099. Check whether views, triggers, events or routines depend on the affected tables, and include any present objects in the backup. Set `max_allowed_packet` above the 10 MiB upload limit to allow for query overhead.
2. Pause writes from both clients for the deployment window. Take a fresh `mysqldump` backup with `--single-transaction --hex-blob --result-file` outside the repository. Protect it as student data. Restore it into a separate schema or instance and compare tables, row counts, key relationships, and existing records.
3. After explicit approval, apply the approved files in order. Check each migration's exit status, constraints and indexes before continuing. Deploy the matching backend and frontend together. New admissions require migration 101, and the new transfer and withdrawal endpoints require migration 102.
4. Verify draft upload, review, admission, and scoped reads. Check that admitting an applicant reassigns the same document IDs and storage keys. Include the document tables and binary contents in future backups and restores.

## Storage, retention, and rollback

Files are stored as private MySQL binary data under a generated UUID. Metadata, file bytes, and ownership changes commit in the same transaction. Failed transactions leave no detached files. Drafts expire after 24 hours and are cleaned up in bounded batches when a new draft is opened. Cleanup targets only expired drafts and their unclaimed files. Submitted or enrolled files remain linked to their records.

If deployment fails, pause new admission and document writes. Keep the new tables while diagnosing or rolling back the application so uploaded files remain recoverable. If SQL rollback is necessary, back up the new tables and review what has been recorded since deployment. Only remove the new tables after explicit approval and preservation of their contents. If the pre-deployment backup is needed, restore it to a separate instance first and reconcile post-deployment records before any shared recovery.

Do not reverse migration 100 by restoring the old actor constraint or shrinking the action enum once new audit events exist. Do not shrink migration 102's event enum after transfers or withdrawals have been recorded. Keep those audit and progression records intact during application rollback. MySQL applies these DDL statements outside application transactions.

On 8 December 2026, the pre-migration backup restored into a separate schema on isolated MySQL 8.0.46. Re-dumping the restored schema produced the same SHA-256 hash. Sequential application of 100 and 101 preserved rows across 35 existing tables, with explicit comparison of all original audit columns and the new NULL metadata. Migration 102 applied afterward on the same isolated fixture. The rehearsal did not connect to the shared database.

A second backup taken after the integration tests restored into another isolated schema. SQL queries matched ownership, file size, status and SHA-256 hashes for all 33 fixture documents, along with audit and progression row counts. This exercised recovery of the binary data that did not exist in the pre-migration backup.

PDF uploads support conventional, unencrypted files with a readable object layout. PDFs containing active actions, embedded files, or compressed object streams require a new export. Signature, structural, and size checks are performed locally. A malware scanning service is a separate deployment dependency if the institution requires one.
