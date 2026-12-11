import { Hono, type Context } from "hono";
import { type AppEnv, randomToken, sha256Hex } from "./auth";
import { ingestRawEmail } from "./ingest";

// Real guest mail. A small Google script in the host's Gmail (read-only there) posts each Airbnb or
// Booking.com email here with the account's mailbox key. The desk only receives: nothing here sends.

const MAX_RAW = 2_000_000; // characters of one raw email

const hashKey = (key: string) => sha256Hex(`mailbox:${key}`);

// POST /api/inbound  { raw: "<the whole email source>" } or { ping: true }   Authorization: Bearer <mailbox key>
export async function inbound(c: Context<AppEnv>) {
  const key = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(c.req.header("authorization") ?? "")?.[1];
  if (!key) return c.json({ error: "The mailbox key is missing." }, 401);
  const db = c.env.DB;
  const row = await db.prepare("SELECT account_id FROM mailbox_keys WHERE key_hash = ?").bind(await hashKey(key)).first<{ account_id: string }>();
  if (!row) return c.json({ error: "Unknown mailbox key. Copy a fresh script from the desk Settings." }, 401);
  const b = await c.req.json<{ raw?: unknown; ping?: unknown }>().catch(() => ({}) as { raw?: unknown; ping?: unknown });
  const seen = () => db.prepare("UPDATE mailbox_keys SET last_used_at = ? WHERE account_id = ?").bind(new Date().toISOString(), row.account_id).run();
  // The script checks in after every run, also when there was no new mail, so Settings can show it is alive.
  if (b.ping === true) {
    await seen();
    return c.json({ ok: true });
  }
  const raw = typeof b.raw === "string" ? b.raw : "";
  if (!raw.trim()) return c.json({ error: "No email in the request." }, 400);
  if (raw.length > MAX_RAW) return c.json({ error: "This email is too big to read." }, 413);
  const r = await ingestRawEmail(db, row.account_id, raw, false);
  await seen();
  return c.json({ status: r.status, added: r.added });
}

// Behind the login: is the Gmail script connected, and when did the last guest email arrive.
export const mailboxApi = new Hono<AppEnv>();

mailboxApi.get("/mailbox", async (c) => {
  const accountId = c.get("accountId");
  const db = c.env.DB;
  const [key, mail, chats] = await Promise.all([
    db.prepare("SELECT created_at, last_used_at FROM mailbox_keys WHERE account_id = ?").bind(accountId).first<{ created_at: string; last_used_at: string | null }>(),
    db.prepare("SELECT count(*) AS n, max(created_at) AS last FROM inbound_emails WHERE account_id = ? AND is_test = 0").bind(accountId).first<{ n: number; last: string | null }>(),
    db.prepare("SELECT count(*) AS n FROM conversations WHERE account_id = ? AND is_test = 0").bind(accountId).first<{ n: number }>(),
  ]);
  return c.json({
    connected: Boolean(key),
    key_created_at: key?.created_at ?? null,
    last_seen_at: key?.last_used_at ?? null,
    emails: mail?.n ?? 0,
    last_email_at: mail?.last ?? null,
    real_chats: chats?.n ?? 0,
  });
});

// A new key replaces the old one, so an old copy of the script stops working.
mailboxApi.post("/mailbox/key", async (c) => {
  const accountId = c.get("accountId");
  const key = randomToken();
  await c.env.DB
    .prepare(
      `INSERT INTO mailbox_keys (account_id, key_hash) VALUES (?, ?)
       ON CONFLICT(account_id) DO UPDATE SET key_hash = excluded.key_hash, created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), last_used_at = NULL`,
    )
    .bind(accountId, await hashKey(key))
    .run();
  return c.json({ key });
});
