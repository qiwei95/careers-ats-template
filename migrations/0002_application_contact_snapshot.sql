-- Contact details as submitted with each application. A public submission must never
-- change an existing candidate's details or WhatsApp opt-out (see review 2026-11-26).
ALTER TABLE applications ADD COLUMN applicant_name TEXT;
ALTER TABLE applications ADD COLUMN applicant_phone TEXT;
ALTER TABLE applications ADD COLUMN applicant_portfolio TEXT;
