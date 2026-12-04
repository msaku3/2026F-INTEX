-- MIGRATION 002 extends the existing public inquiry table after the core SR&C schema has created it. The Contact
-- form already has a base inquiry record; these columns add the workflow and extra form data used by the admin CRM.
-- This is specifically the donor/visitor Contact-page message stream, not the Field app staff_question inbox.
-- status stores the current follow-up stage; details stores optional structured selections as JSONB; replies stores
-- message history as an array; reply_draft stores text that is not yet emailed; last_response_at supports overdue
-- calculations. IF NOT EXISTS lets this migration be safely re-applied when a deployment process retries it.
ALTER TABLE inquiry
  ADD COLUMN IF NOT EXISTS status VARCHAR(40) NOT NULL DEFAULT 'New',
  ADD COLUMN IF NOT EXISTS details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS replies JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS reply_draft TEXT,
  ADD COLUMN IF NOT EXISTS last_response_at TIMESTAMPTZ;

-- The CRM frequently filters inquiries by status and then orders newest submissions first. This compound index
-- supports that access pattern by placing status first and submitted_at second. CREATE INDEX IF NOT EXISTS makes
-- rerunning the migration harmless if the index was successfully created on an earlier attempt.
CREATE INDEX IF NOT EXISTS inquiry_status_submitted_idx
  ON inquiry (status, submitted_at DESC);
