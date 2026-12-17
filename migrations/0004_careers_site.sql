-- v1.2 careers site: structured bilingual job content, talent pool, Drive-link resumes, application language.
ALTER TABLE jobs ADD COLUMN title_en TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN work_arrangement TEXT NOT NULL DEFAULT 'onsite';
ALTER TABLE jobs ADD COLUMN salary_min INTEGER;
ALTER TABLE jobs ADD COLUMN salary_max INTEGER;
ALTER TABLE jobs ADD COLUMN show_salary INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN closing_date TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN kind TEXT NOT NULL DEFAULT 'job';
-- JSON: {summary:{zh,en}, responsibilities:{zh:[],en:[]}, requirements, nice_to_have, benefits}
ALTER TABLE jobs ADD COLUMN content_json TEXT;
ALTER TABLE jobs ADD COLUMN use_default_benefits INTEGER NOT NULL DEFAULT 1;
ALTER TABLE jobs ADD COLUMN opened_at INTEGER;
UPDATE jobs SET opened_at = updated_at WHERE status = 'open';

ALTER TABLE applications ADD COLUMN lang TEXT NOT NULL DEFAULT 'en';
ALTER TABLE applications ADD COLUMN interests TEXT NOT NULL DEFAULT '';
ALTER TABLE applications ADD COLUMN resume_link TEXT NOT NULL DEFAULT '';
ALTER TABLE applications ADD COLUMN moved_from_job_id TEXT;

-- The talent pool is a special, always-listed "job".
INSERT OR IGNORE INTO jobs(id,slug,title,title_en,department,location,employment_type,description,requirements,status,created_at,updated_at,kind,opened_at,use_default_benefits)
VALUES ('talent-pool','talent-pool','自荐加入（人才库）','Join our talent pool','','', 'full_time','','','open',
  CAST(strftime('%s','now') AS INTEGER)*1000, CAST(strftime('%s','now') AS INTEGER)*1000, 'talent_pool', CAST(strftime('%s','now') AS INTEGER)*1000, 0);
