-- PRD-next F4: candidates pick their own Interview time from a private link.
CREATE TABLE booking_links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  -- The link itself, encrypted, so HR can copy it again.
  token_enc TEXT NOT NULL,
  application_id TEXT NOT NULL REFERENCES applications(id),
  interviewer_ids TEXT NOT NULL,
  owner_staff_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('online','onsite')),
  location TEXT NOT NULL DEFAULT '',
  duration_min INTEGER NOT NULL,
  notes_for_interviewers TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','booked','cancelled')),
  interview_id TEXT,
  reschedule_count INTEGER NOT NULL DEFAULT 0,
  candidate_note TEXT NOT NULL DEFAULT '',
  candidate_note_at INTEGER,
  expires_at INTEGER NOT NULL,
  window_end INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  booked_at INTEGER
);
CREATE INDEX booking_links_application ON booking_links(application_id, created_at);

-- The "here is your booking link" email points at its link.
ALTER TABLE messages ADD COLUMN booking_id TEXT;
