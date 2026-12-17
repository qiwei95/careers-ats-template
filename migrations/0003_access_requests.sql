-- People who signed in (Google / email code) but are not on the team yet. An Admin approves or rejects them.
CREATE TABLE access_requests (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','rejected')),
  requested_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT
);
CREATE INDEX access_requests_status ON access_requests(status, requested_at);
