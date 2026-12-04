-- MIGRATION 003 adds the consent flag required by the Field photo workflow. Run it after the core schema has
-- created field_entry and photo. Actual image bytes are uploaded to a private S3 bucket; PostgreSQL stores only
-- the field entry's consent state and each image's private object key in photo.s3_key. This migration does not
-- create the S3 bucket, grant AWS permissions, or alter the app's upload endpoint configuration.
ALTER TABLE field_entry
  ADD COLUMN IF NOT EXISTS photo_consent BOOLEAN NOT NULL DEFAULT FALSE;

-- One S3 object key must point to one photo-table row. The unique index allows the app's ON CONFLICT operation
-- to recognize the same photo on an offline retry and update the existing reference instead of inserting another.
CREATE UNIQUE INDEX IF NOT EXISTS photo_s3_key_unique_idx ON photo (s3_key);
-- Admin and public-photo queries first gather photos by entry_id. This index speeds those lookups without changing
-- which rows are returned; it is separate from the unique key index because they serve different access patterns.
CREATE INDEX IF NOT EXISTS photo_entry_id_idx ON photo (entry_id);
