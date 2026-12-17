-- Application form v2: jobs can be open for several types and ask their own questions;
-- applications keep the candidate's answers, the ad source and HR's phone screen;
-- interview feedback gets a values score and a mindset note.

ALTER TABLE jobs ADD COLUMN employment_types TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN questions_json TEXT NOT NULL DEFAULT '';
UPDATE jobs SET employment_types = employment_type WHERE employment_types = '';
UPDATE jobs SET employment_types = 'full_time,part_time' WHERE kind = 'talent_pool';

ALTER TABLE applications ADD COLUMN details_json TEXT NOT NULL DEFAULT '';
ALTER TABLE applications ADD COLUMN answers_json TEXT NOT NULL DEFAULT '';
ALTER TABLE applications ADD COLUMN source_json TEXT NOT NULL DEFAULT '';
ALTER TABLE applications ADD COLUMN screen_json TEXT NOT NULL DEFAULT '';

ALTER TABLE interview_feedback ADD COLUMN values_score INTEGER CHECK (values_score IS NULL OR values_score BETWEEN 1 AND 10);
ALTER TABLE interview_feedback ADD COLUMN mindset TEXT NOT NULL DEFAULT '';
