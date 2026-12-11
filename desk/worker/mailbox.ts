import { Hono, type Context } from "hono";
import { type AppEnv, randomToken, sha256Hex } from "./auth";
import { ingestRawEmail, newId } from "./ingest";

// Real guest mail. A small Google script in the host's Gmail (read-only there) posts each Airbnb or
// Booking.com email here with the account's mailbox key. The desk only receives: nothing here sends.

const MAX_RAW = 2_000_000; // characters of one raw email

const hashKey = (key: string) => sha256Hex(`mailbox:${key}`);
const UNSIGNED = "skipped: not signed by Airbnb or Booking.com";

// The email's headers, with folded lines joined.
export function headerBlock(raw: string): string {
  const end = raw.search(/\r?\n\r?\n/);
  return (end === -1 ? raw : raw.slice(0, end)).replace(/\r?\n[ \t]+/g, " ");
}

export function header(head: string, name: string): string {
  const m = new RegExp(`^${name}:[ \\t]*(.*)$`, "im").exec(head);
  return m ? m[1].trim() : "";
}

const PLATFORM_DOMAIN = /(?:^|\.)(airbnb\.com|booking\.com)$/;

// True when Gmail's own check (the top Authentication-Results header, which Gmail adds above every
// header the sender wrote) found a valid DKIM signature from the same platform the From address
// names, or a DMARC pass for it. A sender cannot forge Gmail's verdict: their own copies of this
// header sit below Gmail's.
export function signedByPlatform(raw: string): boolean {
  const head = headerBlock(raw);
  const from = /@([a-z0-9.-]+)>?\s*$/i.exec(header(head, "from"))?.[1]?.toLowerCase() ?? "";
  const platform = PLATFORM_DOMAIN.exec(from)?.[1];
  if (!platform) return false;
  const first = /^Authentication-Results:[ \t]*(.*)$/im.exec(head)?.[1] ?? "";
  if (!/^mx\.google\.com;/i.test(first)) return false;
  const passes = (domain: string | undefined) => Boolean(domain) && PLATFORM_DOMAIN.exec(domain!.toLowerCase())?.[1] === platform;
  for (const part of first.split(";")) {
    const dkim = /\bdkim=pass\b.*?\bheader\.(?:i|d)=@?([a-z0-9.-]+)/i.exec(part);
    if (dkim && passes(dkim[1])) return true;
    const dmarc = /\bdmarc=pass\b.*?\bheader\.from=([a-z0-9.-]+)/i.exec(part);
    if (dmarc && passes(dmarc[1])) return true;
  }
  return false;
}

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
  // Anyone can write an email that claims to be from Airbnb. Only mail Gmail itself saw signed by
  // Airbnb or Booking.com becomes a chat; the rest is noted (Settings shows the count) and dropped.
  if (!signedByPlatform(raw)) {
    const head = headerBlock(raw);
    await db
      .prepare("INSERT INTO inbound_emails (id, account_id, message_id, from_address, subject, raw, result, is_test) VALUES (?, ?, ?, ?, ?, '', ?, 0)")
      .bind(newId("eml"), row.account_id, header(head, "message-id") || null, header(head, "from").slice(0, 300), header(head, "subject").slice(0, 300), UNSIGNED)
      .run();
    await seen();
    return c.json({ status: "skipped", added: 0 });
  }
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
    db.prepare("SELECT count(*) AS n, max(created_at) AS last, sum(result = ?) AS unsigned FROM inbound_emails WHERE account_id = ? AND is_test = 0").bind(UNSIGNED, accountId).first<{ n: number; last: string | null; unsigned: number | null }>(),
    db.prepare("SELECT count(*) AS n FROM conversations WHERE account_id = ? AND is_test = 0").bind(accountId).first<{ n: number }>(),
  ]);
  return c.json({
    connected: Boolean(key),
    key_created_at: key?.created_at ?? null,
    last_seen_at: key?.last_used_at ?? null,
    emails: mail?.n ?? 0,
    last_email_at: mail?.last ?? null,
    real_chats: chats?.n ?? 0,
    unsigned: mail?.unsigned ?? 0, // emails dropped because Gmail did not see them signed by the platform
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
