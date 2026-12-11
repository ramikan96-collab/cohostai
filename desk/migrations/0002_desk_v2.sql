-- Desk v2 (2026-12-11): tags on chats, draft details for the stay panel, the KASA calendar link
-- per unit, and photos/videos per unit. Additive only: no row is changed or lost.

-- Topic tags on a chat (JSON string[]): free keyword rules at ingest plus the AI's tags per draft.
-- NULL = not worked out yet; the inbox fills it in the first time it lists the chat.
ALTER TABLE conversations ADD COLUMN tags TEXT;

-- What came with a draft (JSON): AI tags, a better-fit unit, the house rules it was checked against.
ALTER TABLE drafts ADD COLUMN meta TEXT NOT NULL DEFAULT '{}';

-- The unit's id in the KASA calendar, where its stays (arrivals, departures) are read from.
ALTER TABLE properties ADD COLUMN calendar_unit_id TEXT;
UPDATE properties SET calendar_unit_id = 'big-kasa' WHERE id = 'prop_bigkasa' AND calendar_unit_id IS NULL;
UPDATE properties SET calendar_unit_id = 'small-kasa' WHERE id = 'prop_smallkasa' AND calendar_unit_id IS NULL;
UPDATE properties SET calendar_unit_id = 'roni-s-room' WHERE id = 'prop_studio' AND calendar_unit_id IS NULL;
UPDATE properties SET calendar_unit_id = 'renaissance-estate' WHERE id = 'prop_beitrakia' AND calendar_unit_id IS NULL;

-- Photos and videos per unit, shared with booked guests as a link (/m/<id>).
-- id is 128 random bits (hex): it is also the public link, so it cannot be guessed.
CREATE TABLE media (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  property_id TEXT NOT NULL REFERENCES properties(id),
  folder TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video')),
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  upload_id TEXT,                       -- R2 multipart upload id while a big file is uploading
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_media_property ON media(account_id, property_id, folder, created_at);
