-- Apply after the core SR&C schema is deployed.
-- Stores dashboard workflow fields and form details that are not columns in the
-- base inquiry table. Donor/visitor inquiries remain distinct from staff_question.
ALTER TABLE inquiry
  ADD COLUMN IF NOT EXISTS status VARCHAR(40) NOT NULL DEFAULT 'New',
  ADD COLUMN IF NOT EXISTS details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS replies JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS reply_draft TEXT,
  ADD COLUMN IF NOT EXISTS last_response_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS inquiry_status_submitted_idx
  ON inquiry (status, submitted_at DESC);
