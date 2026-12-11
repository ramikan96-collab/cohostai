-- Desk v3 (2026-12-11): real guest mail from the host's Gmail, one-time phone login codes, and the
-- link that opens each chat in Airbnb or Booking.com. No row is lost; only test chats' keys change.

-- Where this chat lives on its platform (an Airbnb thread, a Booking.com reservation chat).
ALTER TABLE conversations ADD COLUMN open_url TEXT;

-- The key the Gmail script uses to hand guest emails to the desk. Only its SHA-256 is kept.
CREATE TABLE mailbox_keys (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_used_at TEXT
);

-- One-time phone codes (10 digits) to log a phone in from a desk that is already logged in. 10 minutes each.
-- session_expires_at: the phone's session ends no later than the session that made the code, so a
-- code cannot stretch a login forever.
CREATE TABLE login_codes (
  code_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  expires_at TEXT NOT NULL,
  session_expires_at TEXT NOT NULL
);

-- Test lab chats move to their own key space ("test:..."), so a real chat can never clash with one.
-- Only made-up test chats are touched; their content is unchanged.
UPDATE conversations SET thread_key = 'test:' || thread_key WHERE is_test = 1 AND thread_key NOT LIKE 'test:%';
