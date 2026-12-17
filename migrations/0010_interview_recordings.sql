-- PRD-next F1: AI summary of an Interview (from the Google Meet recording via Gemini, or a pasted transcript).
-- One row per Interview. Kept until the Interview / candidate is deleted (kept for good).
CREATE TABLE interview_recordings (
  interview_id TEXT PRIMARY KEY REFERENCES interviews(id),
  -- HR wants this Interview recorded and summarised (default on for online Interviews).
  record INTEGER NOT NULL DEFAULT 1,
  -- The candidate said they do not agree to recording.
  declined INTEGER NOT NULL DEFAULT 0,
  -- waiting: Interview not over / recording not found yet; uploading / processing: with Gemini; done; no_recording; failed; off.
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','uploading','processing','done','no_recording','failed','off')),
  source TEXT NOT NULL DEFAULT '',
  auto_record TEXT NOT NULL DEFAULT '',
  conference_record TEXT NOT NULL DEFAULT '',
  drive_file_id TEXT NOT NULL DEFAULT '',
  gemini_file TEXT NOT NULL DEFAULT '',
  transcript TEXT,
  summary TEXT,
  model TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX interview_recordings_status ON interview_recordings(status, updated_at);
