-- CohostAI desk: first schema. Every row carries account_id so more hosts can be added later.

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE settings (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  host_name TEXT NOT NULL DEFAULT '',
  host_language TEXT NOT NULL DEFAULT 'en',
  default_tone TEXT NOT NULL DEFAULT 'warm',
  signature TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE login_failures (
  ip TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_login_failures ON login_failures(ip, created_at);

-- Units at one address that share a host style form a group (Good Living has three units).
-- The group holds how this host answers guests and the facts every unit shares.
CREATE TABLE property_groups (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL,
  host_name TEXT NOT NULL DEFAULT '',   -- the name guests know the host by
  rules TEXT NOT NULL DEFAULT '',       -- how this house answers guests (from the guest-reply skill)
  knowledge TEXT NOT NULL DEFAULT '',   -- facts true for every unit in the group
  booked_only TEXT NOT NULL DEFAULT '', -- shared facts the AI sees only for booked guests (phone, directions)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_property_groups_account ON property_groups(account_id);

CREATE TABLE properties (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  group_id TEXT REFERENCES property_groups(id),
  name TEXT NOT NULL,
  airbnb_title TEXT NOT NULL DEFAULT '',
  booking_title TEXT NOT NULL DEFAULT '',
  check_in_time TEXT NOT NULL DEFAULT '',
  check_out_time TEXT NOT NULL DEFAULT '',
  wifi_name TEXT NOT NULL DEFAULT '',
  wifi_password TEXT NOT NULL DEFAULT '',
  parking TEXT NOT NULL DEFAULT '',
  house_rules TEXT NOT NULL DEFAULT '',
  extra_info TEXT NOT NULL DEFAULT '',
  knowledge TEXT NOT NULL DEFAULT '',   -- what the AI knows about this unit (any guest)
  booked_only TEXT NOT NULL DEFAULT '', -- unit facts the AI sees only for booked guests (arrival steps)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_properties_account ON properties(account_id);

-- One conversation per guest stay. thread_key decides which conversation a new email joins:
--   booking:<reservation number>  for Booking.com
--   airbnb:<guest>|<listing>|<check-in>  for Airbnb
CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  property_id TEXT REFERENCES properties(id),
  platform TEXT NOT NULL CHECK (platform IN ('airbnb', 'booking')),
  thread_key TEXT NOT NULL,
  guest_name TEXT NOT NULL DEFAULT '',
  listing_title TEXT NOT NULL DEFAULT '',
  check_in TEXT,
  check_out TEXT,
  booking_number TEXT,
  reply_to TEXT,
  -- Where the stay stands, separate from whether the guest is waiting for an answer.
  status TEXT NOT NULL DEFAULT 'inquiry'
    CHECK (status IN ('inquiry', 'booked', 'canceled', 'review', 'done')),
  needs_reply INTEGER NOT NULL DEFAULT 1,
  unread INTEGER NOT NULL DEFAULT 1,
  is_test INTEGER NOT NULL DEFAULT 0,
  last_message_at TEXT NOT NULL,
  last_preview TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (account_id, thread_key)
);
CREATE INDEX idx_conversations_inbox ON conversations(account_id, last_message_at DESC);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  role TEXT NOT NULL CHECK (role IN ('guest', 'host', 'system')),
  body TEXT NOT NULL,
  body_host_language TEXT,
  source TEXT NOT NULL CHECK (source IN ('email', 'test', 'manual', 'desk')),
  email_message_id TEXT,
  delivered INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_messages_conversation ON messages(conversation_id, sent_at);
CREATE UNIQUE INDEX idx_messages_email_dedup ON messages(account_id, email_message_id, body)
  WHERE email_message_id IS NOT NULL;

CREATE TABLE drafts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  tone TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  guest_language TEXT NOT NULL DEFAULT '',
  reply TEXT NOT NULL,
  reply_host_language TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_drafts_conversation ON drafts(conversation_id, created_at DESC);

-- Every email that came in, parsed or not, so a bad parse can be fixed and replayed.
CREATE TABLE inbound_emails (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  message_id TEXT,
  from_address TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  raw TEXT NOT NULL,
  result TEXT NOT NULL,
  is_test INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Usage log (draft counts per account): the daily free-AI cap reads it, plans and limits later.
CREATE TABLE usage_events (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  kind TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Seed: Rami's account, the three Good Living units and Beit Rakia. Their facts and rules are
-- filled in by scripts/import-skill.mjs from the guest-reply skill (never committed here).
INSERT INTO accounts (id, name) VALUES ('acc_rami', 'Rami');
INSERT INTO settings (account_id, host_name, host_language, default_tone) VALUES ('acc_rami', 'Rami', 'en', 'warm');
INSERT INTO property_groups (id, account_id, name) VALUES ('grp_goodliving', 'acc_rami', 'Good Living');
INSERT INTO properties (id, account_id, group_id, name) VALUES ('prop_bigkasa', 'acc_rami', 'grp_goodliving', 'Big Kasa');
INSERT INTO properties (id, account_id, group_id, name) VALUES ('prop_smallkasa', 'acc_rami', 'grp_goodliving', 'Small Kasa');
INSERT INTO properties (id, account_id, group_id, name) VALUES ('prop_studio', 'acc_rami', 'grp_goodliving', 'Private Studio');
INSERT INTO properties (id, account_id, name) VALUES ('prop_beitrakia', 'acc_rami', 'Beit Rakia');
