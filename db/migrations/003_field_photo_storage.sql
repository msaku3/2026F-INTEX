-- Apply after the core schema. The image bytes live in a private S3 bucket;
-- photo.s3_key stores each object's key and this index makes retries safe.
ALTER TABLE field_entry
  ADD COLUMN IF NOT EXISTS photo_consent BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS photo_s3_key_unique_idx ON photo (s3_key);
CREATE INDEX IF NOT EXISTS photo_entry_id_idx ON photo (entry_id);
