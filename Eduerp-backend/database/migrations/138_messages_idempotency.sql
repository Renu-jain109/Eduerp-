-- Messages: server-side idempotency for composed messages and replies.
-- NOT executed automatically. Apply only after explicit approval and a fresh backup.
-- Requires migrations 130 and 137_messages_threads_templates.sql. Not safe to run twice: the ALTER fails the second time.
-- It adds two nullable columns and one unique index to messages. No row is changed or deleted.
-- Existing rows keep NULL keys, and MySQL allows many NULLs in a unique index.
-- Until it is applied, the app keeps the same rule in server memory only (10 minutes, lost on restart).

ALTER TABLE messages
  ADD COLUMN idempotency_key VARCHAR(64) NULL AFTER parent_message_id,
  ADD COLUMN idempotency_hash CHAR(64) NULL AFTER idempotency_key,
  ADD UNIQUE KEY uq_messages_sender_idempotency (sender_user_id, idempotency_key);
