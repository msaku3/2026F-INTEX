-- Apply after the core schema. The image bytes live in a private S3 bucket;
-- photo.s3_key stores each object's key and this index makes retries safe.
-- Consent is stored with the field entry. The photo table stores only private S3 object keys, not image bytes.
ALTER TABLE field_entry
  ADD COLUMN IF NOT EXISTS photo_consent BOOLEAN NOT NULL DEFAULT FALSE;

-- Unique keys let an upload retry update the same photo reference instead of adding a duplicate row.
CREATE UNIQUE INDEX IF NOT EXISTS photo_s3_key_unique_idx ON photo (s3_key);
-- Most admin/public-photo reads start with an entry ID, so this index helps those lookups.
CREATE INDEX IF NOT EXISTS photo_entry_id_idx ON photo (entry_id);
