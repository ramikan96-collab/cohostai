import PostalMime from "postal-mime";
import { parseEmail, threadKey, type ParsedEmail } from "../shared/parse";
import { keywordTags, mergeTags, parseTags } from "../shared/tags";

export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;

export interface IngestResult {
  status: "stored" | "duplicate" | "skipped" | "error";
  reason?: string;
  conversationId?: string;
  added: number;
  parsed?: ParsedEmail;
}

interface PropertyRow {
  id: string;
  name: string;
  airbnb_title: string;
  booking_title: string;
}

interface ConversationRow {
  id: string;
  status: string;
  property_id: string | null;
  listing_title: string;
  check_in: string | null;
  check_out: string | null;
  guest_name: string;
  booking_number: string | null;
  reply_to: string | null;
  tags: string | null;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export function matchProperty(properties: PropertyRow[], platform: string, listing: string): string | null {
  const l = norm(listing);
  if (!l) return null;
  for (const p of properties) {
    const title = norm(platform === "airbnb" ? p.airbnb_title : p.booking_title);
    if (title && title === l) return p.id;
  }
  // An exact title or name wins outright: "Private Studio" is the Private Studio even though
  // Small Kasa's Airbnb title is "Free Parking, Private Studio with Terrace".
  for (const p of properties) {
    if ([p.airbnb_title, p.booking_title, p.name].some((t) => norm(t) && norm(t) === l)) return p.id;
  }
  // The listing contains a known title or name: the longest one wins.
  let best: { id: string; len: number } | null = null;
  for (const p of properties) {
    for (const t of [p.airbnb_title, p.booking_title, p.name]) {
      const n = norm(t);
      if (n && l.includes(n) && (!best || n.length > best.len)) best = { id: p.id, len: n.length };
    }
  }
  if (best) return best.id;
  // A known title contains the (shortened) listing: only when exactly one property fits.
  const loose = properties.filter((p) => [p.airbnb_title, p.booking_title, p.name].some((t) => norm(t).includes(l)));
  return loose.length === 1 ? loose[0].id : null;
}

async function findConversation(db: D1Database, accountId: string, p: ParsedEmail, key: string): Promise<ConversationRow | null> {
  const cols = "id, status, property_id, listing_title, check_in, check_out, guest_name, booking_number, reply_to, tags";
  const exact = await db
    .prepare(`SELECT ${cols} FROM conversations WHERE account_id = ? AND thread_key = ?`)
    .bind(accountId, key)
    .first<ConversationRow>();
  if (exact) return exact;
  if (p.platform === "booking" && p.bookingNumber) {
    const byNumber = await db
      .prepare(`SELECT ${cols} FROM conversations WHERE account_id = ? AND platform = 'booking' AND booking_number = ?`)
      .bind(accountId, p.bookingNumber)
      .first<ConversationRow>();
    if (byNumber) return byNumber;
  }
  if (!p.guestName) return null;
  // Same guest, same arrival date (Airbnb's confirmation email carries no listing title).
  if (p.checkIn) {
    // Two guests with the same first name arriving the same day: attach to neither, so the
    // wrong guest is never marked booked (booked guests get Wi-Fi and arrival facts).
    const { results: byDate } = await db
      .prepare(`SELECT ${cols} FROM conversations WHERE account_id = ? AND platform = ? AND lower(guest_name) = lower(?) AND check_in = ? ORDER BY last_message_at DESC LIMIT 2`)
      .bind(accountId, p.platform, p.guestName, p.checkIn)
      .all<ConversationRow>();
    if (byDate.length === 1) return byDate[0];
    if (byDate.length > 1) return null;
  }
  // Same guest and listing, recent, when the email has no dates.
  if (!p.checkIn && p.listingTitle) {
    const recent = await db
      .prepare(`SELECT ${cols} FROM conversations WHERE account_id = ? AND platform = ? AND lower(guest_name) = lower(?) AND lower(listing_title) = lower(?) AND last_message_at > ? ORDER BY last_message_at DESC LIMIT 1`)
      .bind(accountId, p.platform, p.guestName, p.listingTitle, new Date(Date.now() - 30 * 86_400_000).toISOString())
      .first<ConversationRow>();
    if (recent) return recent;
  }
  return null;
}

// Stores one raw email. The only way mail enters the desk during the test phase is the Test lab,
// which calls this with isTest = true. Nothing here sends anything anywhere.
export async function ingestRawEmail(db: D1Database, accountId: string, rawEmail: string, isTest: boolean, now = new Date()): Promise<IngestResult> {
  let email;
  try {
    email = await PostalMime.parse(rawEmail);
  } catch (e) {
    return { status: "error", reason: `could not read email: ${(e as Error).message}`, added: 0 };
  }
  const subject = email.subject ?? "";
  const from = email.from ? (email.from.name ? `"${email.from.name}" <${email.from.address}>` : email.from.address ?? "") : "";
  const replyTo = email.replyTo?.[0]?.address ?? "";
  const messageId = email.messageId ?? null;
  const text = email.text ?? (email.html ? email.html.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr)>/gi, "\n").replace(/<[^>]+>/g, "") : "");
  const sentAt = email.date ? new Date(email.date) : now;
  const sentIso = isNaN(sentAt.getTime()) ? now.toISOString() : sentAt.toISOString();

  if (messageId) {
    const seen = await db
      .prepare("SELECT id FROM inbound_emails WHERE account_id = ? AND message_id = ?")
      .bind(accountId, messageId)
      .first();
    if (seen) return { status: "duplicate", reason: "this email was already stored", added: 0 };
  }

  const parsed = parseEmail({ subject, from, replyTo, text, messageId: messageId ?? "" }, now);
  const logEmail = (result: string) =>
    db
      .prepare("INSERT INTO inbound_emails (id, account_id, message_id, from_address, subject, raw, result, is_test) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(newId("eml"), accountId, messageId, from, subject, rawEmail.slice(0, 200_000), result, isTest ? 1 : 0)
      .run();

  if (parsed.kind === "skip" || !parsed.platform) {
    await logEmail(`skipped: ${parsed.reason ?? "unknown"}`);
    return { status: "skipped", reason: parsed.reason, added: 0, parsed };
  }

  const key = threadKey(parsed);
  const { results: properties } = await db
    .prepare("SELECT id, name, airbnb_title, booking_title FROM properties WHERE account_id = ?")
    .bind(accountId)
    .all<PropertyRow>();

  const conv = await findConversation(db, accountId, parsed, key);

  // Skip guest texts already in this conversation (Airbnb digests can repeat a message).
  const fresh: string[] = [];
  const known = new Set<string>();
  if (conv) {
    const { results: existing } = await db
      .prepare("SELECT body FROM messages WHERE conversation_id = ? AND role = 'guest'")
      .bind(conv.id)
      .all<{ body: string }>();
    existing.forEach((m) => known.add(m.body.trim()));
  }
  for (const body of parsed.messages) {
    if (known.has(body.trim())) continue;
    known.add(body.trim());
    fresh.push(body);
  }
  if (conv && parsed.kind === "message" && fresh.length === 0) {
    await logEmail("duplicate: no new guest text");
    return { status: "duplicate", reason: "no new guest text", added: 0, conversationId: conv.id, parsed };
  }
  const preview = (fresh.at(-1) ?? parsed.systemMessage ?? "").slice(0, 160);
  // Free keyword tags over everything the guest wrote; tags the AI added earlier are kept.
  const tags = JSON.stringify(mergeTags(keywordTags([...known]), parseTags(conv?.tags)));
  const statements: D1PreparedStatement[] = [];
  let conversationId: string;

  if (!conv) {
    conversationId = newId("conv");
    const propertyId = matchProperty(properties, parsed.platform, parsed.listingTitle);
    statements.push(
      db
        .prepare(
          `INSERT INTO conversations (id, account_id, property_id, platform, thread_key, guest_name, listing_title, check_in, check_out, booking_number, reply_to, status, needs_reply, unread, is_test, last_message_at, last_preview, tags)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        )
        .bind(
          conversationId, accountId, propertyId, parsed.platform, key, parsed.guestName || (parsed.platform === "booking" ? "Booking.com guest" : "Airbnb guest"),
          parsed.listingTitle, parsed.checkIn, parsed.checkOut, parsed.bookingNumber, parsed.replyTo,
          parsed.status ?? "inquiry", parsed.kind === "message" ? 1 : 0, isTest ? 1 : 0, sentIso, preview, tags,
        ),
    );
  } else {
    conversationId = conv.id;
    // An event moves the stay (booked, canceled); a guest message means they wait for an answer.
    const status = parsed.status ?? conv.status;
    const needsReply = parsed.kind === "message" ? 1 : parsed.status === "canceled" ? 0 : null;
    const propertyId = conv.property_id ?? matchProperty(properties, parsed.platform, parsed.listingTitle || conv.listing_title);
    statements.push(
      db
        .prepare(
          `UPDATE conversations SET status = ?, needs_reply = coalesce(?, needs_reply), unread = 1, property_id = ?, last_message_at = max(last_message_at, ?), last_preview = ?, tags = ?,
             listing_title = CASE WHEN listing_title = '' THEN ? ELSE listing_title END,
             check_in = coalesce(check_in, ?), check_out = coalesce(check_out, ?),
             booking_number = coalesce(booking_number, ?), reply_to = coalesce(?, reply_to),
             guest_name = CASE WHEN guest_name IN ('', 'Booking.com guest', 'Airbnb guest') AND ? != '' THEN ? ELSE guest_name END,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ? AND account_id = ?`,
        )
        .bind(
          status, needsReply, propertyId, sentIso, preview, tags, parsed.listingTitle, parsed.checkIn, parsed.checkOut, parsed.bookingNumber,
          parsed.replyTo, parsed.guestName, parsed.guestName, conversationId, accountId,
        ),
    );
  }

  let added = 0;
  for (const body of fresh) {
    added++;
    statements.push(
      db
        .prepare("INSERT INTO messages (id, account_id, conversation_id, role, body, source, email_message_id, sent_at) VALUES (?, ?, ?, 'guest', ?, ?, ?, ?)")
        .bind(newId("msg"), accountId, conversationId, body, isTest ? "test" : "email", messageId, sentIso),
    );
  }
  if (parsed.systemMessage) {
    added++;
    statements.push(
      db
        .prepare("INSERT INTO messages (id, account_id, conversation_id, role, body, source, email_message_id, sent_at) VALUES (?, ?, ?, 'system', ?, ?, ?, ?)")
        .bind(newId("msg"), accountId, conversationId, parsed.systemMessage, isTest ? "test" : "email", messageId, sentIso),
    );
  }
  statements.push(
    db
      .prepare("INSERT INTO inbound_emails (id, account_id, message_id, from_address, subject, raw, result, is_test) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(newId("eml"), accountId, messageId, from, subject, rawEmail.slice(0, 200_000), `stored: ${conversationId} (+${added})`, isTest ? 1 : 0),
  );
  await db.batch(statements);
  return { status: "stored", conversationId, added, parsed };
}
