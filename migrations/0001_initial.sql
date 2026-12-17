-- Applicant Tracking System v1 schema. All timestamps are UTC milliseconds.
CREATE TABLE staff (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','hr','interviewer')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  employment_type TEXT NOT NULL DEFAULT 'full_time'
    CHECK (employment_type IN ('full_time','part_time','internship','contract')),
  description TEXT NOT NULL DEFAULT '',
  requirements TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE candidates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  portfolio_url TEXT NOT NULL DEFAULT '',
  whatsapp_consent INTEGER NOT NULL DEFAULT 0,
  whatsapp_opt_out INTEGER NOT NULL DEFAULT 0,
  privacy_consent_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE applications (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  job_id TEXT NOT NULL REFERENCES jobs(id),
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new','reviewing','shortlisted','interview_scheduled','interviewed','hired','rejected','withdrawn')),
  note_from_candidate TEXT NOT NULL DEFAULT '',
  resume_key TEXT NOT NULL,
  resume_filename TEXT NOT NULL,
  resume_type TEXT NOT NULL,
  resume_size INTEGER NOT NULL,
  submission_key TEXT NOT NULL UNIQUE,
  submitted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL DEFAULT '',
  -- Reserved for v2 AI summaries (summary only, no scores).
  resume_text TEXT,
  ai_status TEXT,
  ai_summary TEXT,
  ai_evidence TEXT,
  ai_updated_at INTEGER
);
CREATE INDEX applications_job ON applications(job_id, submitted_at);
CREATE INDEX applications_status ON applications(status, submitted_at);
CREATE INDEX applications_candidate ON applications(candidate_id);

CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX notes_application ON notes(application_id, created_at);

CREATE TABLE interviews (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id),
  start_at INTEGER NOT NULL,
  duration_min INTEGER NOT NULL CHECK (duration_min BETWEEN 10 AND 480),
  mode TEXT NOT NULL CHECK (mode IN ('online','onsite')),
  location TEXT NOT NULL DEFAULT '',
  meet_link TEXT NOT NULL DEFAULT '',
  notes_for_interviewers TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled','confirmed','reschedule_requested','cancelled','completed','no_show')),
  owner_staff_id TEXT NOT NULL REFERENCES staff(id),
  calendar_event_id TEXT NOT NULL,
  sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending','synced','failed')),
  sync_error TEXT NOT NULL DEFAULT '',
  whatsapp_sent_at INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX interviews_application ON interviews(application_id);
CREATE INDEX interviews_time ON interviews(start_at);

CREATE TABLE interview_interviewers (
  interview_id TEXT NOT NULL REFERENCES interviews(id),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  PRIMARY KEY (interview_id, staff_id)
);
CREATE INDEX interviewers_staff ON interview_interviewers(staff_id);

CREATE TABLE interview_feedback (
  interview_id TEXT NOT NULL REFERENCES interviews(id),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  recommendation TEXT NOT NULL CHECK (recommendation IN ('recommend','not_recommend','undecided')),
  comment TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (interview_id, staff_id)
);

CREATE TABLE whatsapp_log (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id),
  interview_id TEXT,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  template TEXT NOT NULL,
  clicked_at INTEGER NOT NULL
);
CREATE INDEX whatsapp_application ON whatsapp_log(application_id, clicked_at);

-- Operation log. Never store candidate personal data in detail for deletion events.
CREATE TABLE activity_log (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  application_id TEXT,
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX activity_application ON activity_log(application_id, created_at);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE integrations (
  key TEXT PRIMARY KEY,
  encrypted_value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE oauth_states (
  hash TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
