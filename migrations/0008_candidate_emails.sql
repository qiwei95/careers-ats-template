-- PRD-next F5: automatic candidate emails (sent from hr@ via Gmail).
-- One row per email: queued -> sending -> sent / failed, or cancelled / skipped. The subject and body are
-- filled in when the email is actually sent, so it always uses the latest Interview time and link.
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id),
  interview_id TEXT,
  kind TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'email',
  to_addr TEXT NOT NULL DEFAULT '',
  bcc TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT 'en',
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  send_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','sent','failed','cancelled','skipped')),
  provider_id TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at INTEGER NOT NULL,
  sent_at INTEGER
);
CREATE INDEX messages_due ON messages(status, send_at);
CREATE INDEX messages_application ON messages(application_id, created_at);

ALTER TABLE candidates ADD COLUMN email_opt_out INTEGER NOT NULL DEFAULT 0;
-- The HOD who looks after a job: gets a hidden copy (BCC) of that job's candidate emails.
ALTER TABLE jobs ADD COLUMN hod_staff_id TEXT;
