-- Roles become: admin ("Admin / HR", full access), hod (create jobs, view candidates), interviewer.
-- The old "hr" role is merged into admin. SQLite can't change a CHECK, so the table is rebuilt.
PRAGMA defer_foreign_keys = on;

CREATE TABLE staff_new (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','hod','interviewer')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
INSERT INTO staff_new (id, email, name, role, active, created_at)
  SELECT id, email, name, CASE role WHEN 'hr' THEN 'admin' ELSE role END, active, created_at FROM staff;
DROP TABLE staff;
ALTER TABLE staff_new RENAME TO staff;

PRAGMA defer_foreign_keys = off;
