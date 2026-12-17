-- Lets the monthly AI usage count (activity rows "ai.*" this month) use an index instead of scanning the log.
CREATE INDEX IF NOT EXISTS activity_action ON activity_log(action, created_at);
