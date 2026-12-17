-- Portfolio can now be an uploaded file (PDF, PPTX, ZIP, JPG, PNG) as well as a link.
-- The link keeps living in applicant_portfolio; the file goes to the same R2 bucket as resumes.
ALTER TABLE applications ADD COLUMN portfolio_key TEXT NOT NULL DEFAULT '';
ALTER TABLE applications ADD COLUMN portfolio_filename TEXT NOT NULL DEFAULT '';
ALTER TABLE applications ADD COLUMN portfolio_type TEXT NOT NULL DEFAULT '';
ALTER TABLE applications ADD COLUMN portfolio_size INTEGER NOT NULL DEFAULT 0;
