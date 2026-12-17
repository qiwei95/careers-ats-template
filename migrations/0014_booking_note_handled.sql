-- "None of these times work" notes from the booking page now show on Today until HR deals with them.
ALTER TABLE booking_links ADD COLUMN note_handled_at INTEGER;
ALTER TABLE booking_links ADD COLUMN note_handled_by TEXT NOT NULL DEFAULT '';
