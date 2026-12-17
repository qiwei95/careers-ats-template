-- WhatsApp notifications through YCloud (WhatsApp Cloud API, coexistence with the HR phone app).
-- Outgoing WhatsApp messages use the same "messages" queue as emails (channel='whatsapp', to_addr = phone).
-- delivery: what WhatsApp reported later (accepted / sent / delivered / read / failed).
ALTER TABLE messages ADD COLUMN delivery TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN delivery_at INTEGER;
CREATE INDEX messages_provider ON messages(provider_id);

-- Every WhatsApp conversation line we know about for a candidate:
--   in   = the candidate wrote or pressed a button
--   out  = sent by the system as a free reply (e.g. the reschedule link)
--   app  = HR sent it from the WhatsApp Business app on the phone (echo)
CREATE TABLE whatsapp_inbox (
  id TEXT PRIMARY KEY,
  application_id TEXT,
  phone TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in','out','app')),
  type TEXT NOT NULL DEFAULT 'text',
  text TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '',
  wamid TEXT NOT NULL DEFAULT '',
  -- HR has seen / dealt with it (only for 'in').
  handled INTEGER NOT NULL DEFAULT 0,
  handled_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX whatsapp_inbox_application ON whatsapp_inbox(application_id, created_at);
CREATE INDEX whatsapp_inbox_open ON whatsapp_inbox(handled, direction, created_at);
-- The same WhatsApp message (webhook retries) is stored once.
CREATE UNIQUE INDEX whatsapp_inbox_wamid ON whatsapp_inbox(wamid, direction) WHERE wamid!='';

-- Webhook events already processed (YCloud may send the same event more than once).
CREATE TABLE webhook_events (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
