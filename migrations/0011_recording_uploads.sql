-- PRD-next F1 (2026-11-28): HR can upload an audio recording of an Interview (online or in person) instead of a
-- Google Meet recording (for Workspace plans that cannot record). The file is kept in R2 (RESUMES bucket, key
-- recordings/<interview>/<id>.<ext>) with the application and deleted with the candidate.
ALTER TABLE interview_recordings ADD COLUMN upload_key TEXT NOT NULL DEFAULT '';
ALTER TABLE interview_recordings ADD COLUMN upload_mime TEXT NOT NULL DEFAULT '';
ALTER TABLE interview_recordings ADD COLUMN upload_name TEXT NOT NULL DEFAULT '';
ALTER TABLE interview_recordings ADD COLUMN upload_size INTEGER NOT NULL DEFAULT 0;
ALTER TABLE interview_recordings ADD COLUMN uploaded_by TEXT NOT NULL DEFAULT '';
ALTER TABLE interview_recordings ADD COLUMN uploaded_at INTEGER NOT NULL DEFAULT 0;
