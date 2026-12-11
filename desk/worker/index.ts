import { Hono } from "hono";
import { type AppEnv, createLoginCode, login, logout, logoutEverywhere, requireSession, sameOrigin } from "./auth";
import { inbound, mailboxApi } from "./mailbox";
import { ingestRawEmail, matchProperty, newId } from "./ingest";
import { writeDraft, DraftError } from "./draft";
import { SCENARIOS } from "../shared/fixtures";
import { isTone, LANGUAGES, TONES } from "../shared/tones";
import { DAILY_DRAFT_LIMIT, SENDING_ENABLED } from "./config";
import { calendar, uniqueMatches, type CalendarStay } from "./kasa";
import { mediaApi, mediaPublic } from "./media";
import { keywordTags, mergeTags, parseTags } from "../shared/tags";

const app = new Hono<AppEnv>().basePath("/api");

app.use("*", sameOrigin);
app.get("/health", (c) => c.json({ ok: true, sending_enabled: SENDING_ENABLED }));
app.post("/login", login);
app.post("/logout", logout);
app.post("/inbound", inbound); // the Gmail script, with its mailbox key instead of a login
app.use("*", requireSession);
app.post("/login-code", createLoginCode);
app.post("/logout-everywhere", logoutEverywhere);
app.route("/", mailboxApi);

const text = (v: unknown, max = 4000) => (typeof v === "string" ? v.slice(0, max) : "");

// ─── Account ────────────────────────────────────────────────────────────────

// Drafts written today (UTC), for the free-AI daily cap.
async function draftsToday(db: D1Database, accountId: string): Promise<number> {
  const since = new Date().toISOString().slice(0, 10);
  const row = await db.prepare("SELECT count(*) AS n FROM usage_events WHERE account_id = ? AND kind = 'draft' AND created_at >= ?").bind(accountId, since).first<{ n: number }>();
  return row?.n ?? 0;
}

app.get("/me", async (c) => {
  const id = c.get("accountId");
  const [settings, today] = await Promise.all([
    c.env.DB.prepare("SELECT host_name, host_language, default_tone, signature FROM settings WHERE account_id = ?").bind(id).first(),
    draftsToday(c.env.DB, id),
  ]);
  return c.json({
    account_id: id,
    settings,
    sending_enabled: SENDING_ENABLED,
    ai_ready: Boolean(c.env.AI),
    drafts_today: today,
    draft_limit: DAILY_DRAFT_LIMIT,
    tones: Object.fromEntries(Object.entries(TONES).map(([k, v]) => [k, v.label])),
    languages: LANGUAGES,
  });
});

app.patch("/settings", async (c) => {
  const id = c.get("accountId");
  const b = await c.req.json<Record<string, unknown>>();
  const lang = text(b.host_language, 8);
  const tone = b.default_tone;
  if (lang && !(lang in LANGUAGES)) return c.json({ error: "Unknown language." }, 400);
  if (tone !== undefined && !isTone(tone)) return c.json({ error: "Unknown tone." }, 400);
  await c.env.DB
    .prepare(
      `UPDATE settings SET host_name = coalesce(?, host_name), host_language = coalesce(?, host_language),
         default_tone = coalesce(?, default_tone), signature = coalesce(?, signature),
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE account_id = ?`,
    )
    .bind(
      typeof b.host_name === "string" ? text(b.host_name, 80) : null,
      lang || null,
      isTone(tone) ? tone : null,
      typeof b.signature === "string" ? text(b.signature, 200) : null,
      id,
    )
    .run();
  return c.json({ ok: true });
});

// ─── Properties ─────────────────────────────────────────────────────────────

const PROPERTY_FIELDS = ["name", "airbnb_title", "booking_title", "check_in_time", "check_out_time", "wifi_name", "wifi_password", "parking", "house_rules", "extra_info", "knowledge", "booked_only"] as const;
const LONG_FIELDS = new Set(["knowledge", "booked_only"]);

app.get("/properties", async (c) => {
  const { results } = await c.env.DB
    .prepare(
      `SELECT ${PROPERTY_FIELDS.map((f) => `p.${f}`).join(", ")}, p.id, p.group_id, p.calendar_unit_id, coalesce(g.name, '') AS group_name
       FROM properties p LEFT JOIN property_groups g ON g.id = p.group_id AND g.account_id = p.account_id
       WHERE p.account_id = ? ORDER BY g.name IS NULL, g.name, p.created_at`,
    )
    .bind(c.get("accountId"))
    .all();
  return c.json({ properties: results });
});

app.post("/properties", async (c) => {
  const b = await c.req.json<Record<string, unknown>>();
  const name = text(b.name, 80).trim();
  if (!name) return c.json({ error: "A property needs a name." }, 400);
  const id = newId("prop");
  await c.env.DB.prepare("INSERT INTO properties (id, account_id, name) VALUES (?, ?, ?)").bind(id, c.get("accountId"), name).run();
  return c.json({ id });
});

app.patch("/properties/:id", async (c) => {
  const accountId = c.get("accountId");
  const b = await c.req.json<Record<string, unknown>>();
  const sets: string[] = [];
  const values: string[] = [];
  for (const f of PROPERTY_FIELDS) {
    if (typeof b[f] === "string") {
      if (f === "name" && !(b[f] as string).trim()) return c.json({ error: "A property needs a name." }, 400);
      sets.push(`${f} = ?`);
      values.push(text(b[f], LONG_FIELDS.has(f) ? 8000 : 2000));
    }
  }
  if (!sets.length) return c.json({ ok: true });
  const res = await c.env.DB
    .prepare(`UPDATE properties SET ${sets.join(", ")}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND account_id = ?`)
    .bind(...values, c.req.param("id"), accountId)
    .run();
  if (!res.meta.changes) return c.json({ error: "Property not found." }, 404);
  await relinkConversations(c.env.DB, accountId);
  return c.json({ ok: true });
});

// After listing titles change, attach conversations that had no property yet.
async function relinkConversations(db: D1Database, accountId: string) {
  const { results: props } = await db.prepare("SELECT id, name, airbnb_title, booking_title FROM properties WHERE account_id = ?").bind(accountId).all<{ id: string; name: string; airbnb_title: string; booking_title: string }>();
  const { results: loose } = await db.prepare("SELECT id, platform, listing_title FROM conversations WHERE account_id = ? AND property_id IS NULL").bind(accountId).all<{ id: string; platform: string; listing_title: string }>();
  const updates = loose
    .map((cv) => ({ id: cv.id, pid: matchProperty(props, cv.platform, cv.listing_title) }))
    .filter((u) => u.pid)
    .map((u) => db.prepare("UPDATE conversations SET property_id = ? WHERE id = ? AND account_id = ?").bind(u.pid, u.id, accountId));
  if (updates.length) await db.batch(updates);
}

// ─── Conversations ──────────────────────────────────────────────────────────

interface ListRow {
  id: string;
  platform: "airbnb" | "booking";
  guest_name: string;
  check_in: string | null;
  check_out: string | null;
  status: string;
  is_test: number;
  tags: string | null;
  calendar_unit_id: string | null;
  [k: string]: unknown;
}

// Chats listed before tags existed get their keyword tags once, from what the guest wrote.
async function fillMissingTags(db: D1Database, accountId: string, rows: ListRow[]) {
  const todo = rows.filter((r) => r.tags === null).slice(0, 50);
  if (!todo.length) return;
  const { results } = await db
    .prepare(`SELECT conversation_id, body FROM messages WHERE account_id = ? AND role = 'guest' AND conversation_id IN (${todo.map(() => "?").join(",")})`)
    .bind(accountId, ...todo.map((r) => r.id))
    .all<{ conversation_id: string; body: string }>();
  const updates = todo.map((r) => {
    r.tags = JSON.stringify(keywordTags(results.filter((m) => m.conversation_id === r.id).map((m) => m.body)));
    return db.prepare("UPDATE conversations SET tags = ? WHERE id = ? AND account_id = ? AND tags IS NULL").bind(r.tags, r.id, accountId);
  });
  await db.batch(updates);
}

// A guest who asked as an inquiry and then booked (Booking.com sends no "confirmed" email the
// desk sees): when the KASA calendar has exactly one stay with the same unit, platform, arrival
// day and first name, and no other chat fits that stay, the chat becomes booked. Once only: the
// system message is the marker, so a host who sets it back to Question keeps that choice.
// Test chats are never touched.
const CALENDAR_MARK = "Booked: found in the KASA calendar";
async function markBookedFromCalendar(env: Env, accountId: string, rows: ListRow[]) {
  const real = rows.filter((r) => !r.is_test && r.check_in && r.calendar_unit_id);
  if (!real.some((r) => r.status === "inquiry")) return;
  const cal = await calendar(env);
  if (!cal.connected) return;
  const matches = uniqueMatches(real, cal.stays);
  const open = real.filter((r) => r.status === "inquiry" && matches.has(r.id));
  if (!open.length) return;
  const { results: marked } = await env.DB
    .prepare(`SELECT DISTINCT conversation_id FROM messages WHERE account_id = ? AND role = 'system' AND body LIKE ? AND conversation_id IN (${open.map(() => "?").join(",")})`)
    .bind(accountId, `${CALENDAR_MARK}%`, ...open.map((r) => r.id))
    .all<{ conversation_id: string }>();
  const done = new Set(marked.map((m) => m.conversation_id));
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  const notYet = `NOT EXISTS (SELECT 1 FROM messages WHERE conversation_id = ? AND role = 'system' AND body LIKE '${CALENDAR_MARK}%')`;
  for (const r of open) {
    if (done.has(r.id)) continue;
    const stay = matches.get(r.id)!;
    r.status = "booked";
    statements.push(
      env.DB.prepare(`UPDATE conversations SET status = 'booked', check_out = coalesce(check_out, ?), updated_at = ? WHERE id = ? AND account_id = ? AND status = 'inquiry' AND ${notYet}`)
        .bind(stay.checkOut, now, r.id, accountId, r.id),
      // Only the request whose UPDATE just ran adds the note, so two open screens never add it twice.
      env.DB.prepare(
        `INSERT INTO messages (id, account_id, conversation_id, role, body, source, delivered, sent_at)
         SELECT ?, ?, ?, 'system', ?, 'desk', 0, ?
         WHERE EXISTS (SELECT 1 FROM conversations WHERE id = ? AND account_id = ? AND status = 'booked' AND updated_at = ?) AND ${notYet}`,
      ).bind(newId("msg"), accountId, r.id, `${CALENDAR_MARK}${stay.ref ? ` (${stay.ref})` : ""}.`, now, r.id, accountId, now, r.id),
    );
  }
  if (statements.length) await env.DB.batch(statements);
}

app.get("/conversations", async (c) => {
  const accountId = c.get("accountId");
  const view = c.req.query("view") === "attention" ? "attention" : "all";
  const where = view === "attention" ? "AND (c.needs_reply = 1 OR c.unread = 1)" : "";
  const { results } = await c.env.DB
    .prepare(
      `SELECT c.id, c.platform, c.guest_name, c.listing_title, c.check_in, c.check_out, c.status, c.needs_reply, c.unread, c.is_test,
              c.last_message_at, c.last_preview, c.property_id, c.tags, c.booking_number, p.name AS property_name, p.calendar_unit_id
       FROM conversations c LEFT JOIN properties p ON p.id = c.property_id AND p.account_id = c.account_id
       WHERE c.account_id = ? ${where} ORDER BY c.last_message_at DESC LIMIT 200`,
    )
    .bind(accountId)
    .all<ListRow>();
  await fillMissingTags(c.env.DB, accountId, results);
  // Only on the full list: uniqueness needs every chat in view.
  if (view === "all") await markBookedFromCalendar(c.env, accountId, results).catch((e) => console.warn("calendar sync skipped:", (e as Error).message));
  return c.json({
    conversations: results.map(({ tags, calendar_unit_id: _cal, ...r }) => ({ ...r, tags: parseTags(tags) })),
  });
});

async function loadConversation(db: D1Database, accountId: string, id: string) {
  return db
    .prepare(
      `SELECT c.*, p.name AS property_name, p.calendar_unit_id FROM conversations c LEFT JOIN properties p ON p.id = c.property_id AND p.account_id = c.account_id
       WHERE c.id = ? AND c.account_id = ?`,
    )
    .bind(id, accountId)
    .first<Record<string, unknown> & { id: string; property_id: string | null; status: string; platform: "airbnb" | "booking"; guest_name: string; check_in: string | null; check_out: string | null; tags: string | null; is_test: number; calendar_unit_id: string | null }>();
}

app.get("/conversations/:id", async (c) => {
  const accountId = c.get("accountId");
  const conv = await loadConversation(c.env.DB, accountId, c.req.param("id"));
  if (!conv) return c.json({ error: "Conversation not found." }, 404);
  const [messages, draft] = await Promise.all([
    c.env.DB.prepare("SELECT id, role, body, body_host_language, source, delivered, sent_at FROM messages WHERE conversation_id = ? AND account_id = ? ORDER BY sent_at, created_at").bind(conv.id, accountId).all(),
    c.env.DB.prepare("SELECT id, tone, instructions, guest_language, reply, reply_host_language, meta, created_at FROM drafts WHERE conversation_id = ? AND account_id = ? ORDER BY created_at DESC LIMIT 1").bind(conv.id, accountId).first<Record<string, unknown> & { meta: string }>(),
  ]);
  // The stay in the KASA calendar this chat is about, for the stay panel (never for test chats).
  let stay: CalendarStay | null = null;
  let calendarConnected = false;
  if (conv.calendar_unit_id) {
    const cal = await calendar(c.env);
    calendarConnected = cal.connected;
    if (!conv.is_test && conv.check_in) {
      // Same rule as the inbox: the stay counts only if no other chat could be it.
      const { results: rivals } = await c.env.DB
        .prepare("SELECT c.id, c.platform, c.guest_name, c.check_in, c.booking_number, p.calendar_unit_id FROM conversations c JOIN properties p ON p.id = c.property_id AND p.account_id = c.account_id WHERE c.account_id = ? AND c.is_test = 0 AND c.check_in = ? AND p.calendar_unit_id = ?")
        .bind(accountId, conv.check_in, conv.calendar_unit_id)
        .all<{ id: string; platform: string; guest_name: string; check_in: string | null; booking_number: string | null; calendar_unit_id: string | null }>();
      stay = uniqueMatches(rivals, cal.stays).get(conv.id) ?? null;
    }
  }
  const { tags, ...rest } = conv;
  const { meta, ...draftRest } = draft ?? { meta: "{}" };
  return c.json({
    conversation: { ...rest, tags: parseTags(tags as string | null) },
    messages: messages.results,
    draft: draft ? { ...draftRest, ...parseMeta(meta) } : null,
    stay,
    calendar_connected: calendarConnected,
  });
});

function parseMeta(json: string): Record<string, unknown> {
  try {
    const m = JSON.parse(json) as Record<string, unknown>;
    return {
      notes: Array.isArray(m.notes) ? m.notes : [],
      tags: Array.isArray(m.tags) ? m.tags : [],
      better_unit: typeof m.better_unit === "string" ? m.better_unit : "",
      better_reason: typeof m.better_reason === "string" ? m.better_reason : "",
      checks: Array.isArray(m.checks) ? m.checks : [],
    };
  } catch {
    return {};
  }
}

// ─── Stays (from the KASA calendar, read only) ──────────────────────────────

app.get("/stays", async (c) => {
  const accountId = c.get("accountId");
  const cal = await calendar(c.env);
  const asked = c.req.query("from") ?? "";
  const from = /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(`${asked}T00:00:00Z`)) ? asked : cal.today;
  const days = Math.min(31, Math.max(1, Number(c.req.query("days") ?? 7) || 7));
  const to = new Date(Date.parse(`${from}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const { results: units } = await c.env.DB
    .prepare(
      `SELECT p.id, p.name, p.calendar_unit_id, coalesce(g.name, '') AS group_name FROM properties p
       LEFT JOIN property_groups g ON g.id = p.group_id AND g.account_id = p.account_id
       WHERE p.account_id = ? ORDER BY g.name IS NULL, g.name, p.created_at`,
    )
    .bind(accountId)
    .all<{ id: string; name: string; calendar_unit_id: string | null; group_name: string }>();
  const byCalendarUnit = new Map(units.filter((u) => u.calendar_unit_id).map((u) => [u.calendar_unit_id!, u.id]));
  // Overlapping the window: arrives before it ends and leaves after it starts (or on its first morning).
  const stays = cal.stays.filter((s) => byCalendarUnit.has(s.unitId) && s.checkIn < to && s.checkOut >= from);
  // Open the guest's chat from the stay when the desk has one.
  const { results: convs } = await c.env.DB
    .prepare("SELECT c.id, c.platform, c.guest_name, c.check_in, c.booking_number, p.calendar_unit_id FROM conversations c JOIN properties p ON p.id = c.property_id AND p.account_id = c.account_id WHERE c.account_id = ? AND c.is_test = 0 AND c.check_in >= ? AND c.check_in < ?")
    .bind(accountId, new Date(Date.parse(`${from}T00:00:00Z`) - 62 * 86_400_000).toISOString().slice(0, 10), to)
    .all<{ id: string; platform: string; guest_name: string; check_in: string | null; booking_number: string | null; calendar_unit_id: string | null }>();
  const chatOf = new Map<string, string>();
  for (const [chatId, s] of uniqueMatches(convs, cal.stays)) chatOf.set(s.id, chatId);
  return c.json({
    connected: cal.connected,
    error: cal.error ?? null,
    today: cal.today,
    from,
    to,
    units: units.map(({ id, name, group_name, calendar_unit_id }) => ({ id, name, group_name, has_calendar: Boolean(calendar_unit_id) })),
    stays: stays.map((s) => ({ ...s, property_id: byCalendarUnit.get(s.unitId), conversation_id: chatOf.get(s.id) ?? null })),
  });
});

app.post("/conversations/:id/read", async (c) => {
  await c.env.DB.prepare("UPDATE conversations SET unread = 0 WHERE id = ? AND account_id = ?").bind(c.req.param("id"), c.get("accountId")).run();
  return c.json({ ok: true });
});

const STATUSES = ["inquiry", "booked", "canceled", "review", "done"];

app.patch("/conversations/:id", async (c) => {
  const accountId = c.get("accountId");
  const b = await c.req.json<{ status?: string; needs_reply?: boolean; property_id?: string | null }>();
  if (b.status !== undefined && !STATUSES.includes(b.status)) return c.json({ error: "Unknown status." }, 400);
  if (b.property_id) {
    const owns = await c.env.DB.prepare("SELECT id FROM properties WHERE id = ? AND account_id = ?").bind(b.property_id, accountId).first();
    if (!owns) return c.json({ error: "Property not found." }, 404);
  }
  const res = await c.env.DB
    .prepare(
      `UPDATE conversations SET status = coalesce(?, status), needs_reply = coalesce(?, needs_reply),
         property_id = CASE WHEN ? THEN ? ELSE property_id END,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND account_id = ?`,
    )
    .bind(b.status ?? null, typeof b.needs_reply === "boolean" ? (b.needs_reply ? 1 : 0) : null, b.property_id !== undefined ? 1 : 0, b.property_id ?? null, c.req.param("id"), accountId)
    .run();
  if (!res.meta.changes) return c.json({ error: "Conversation not found." }, 404);
  return c.json({ ok: true });
});

app.post("/conversations/:id/draft", async (c) => {
  const accountId = c.get("accountId");
  const db = c.env.DB;
  const conv = await loadConversation(db, accountId, c.req.param("id"));
  if (!conv) return c.json({ error: "Conversation not found." }, 404);
  const b = await c.req.json<{ tone?: string; instructions?: string }>();
  const settings = await db.prepare("SELECT host_name, host_language, default_tone, signature FROM settings WHERE account_id = ?").bind(accountId).first<{ host_name: string; host_language: string; default_tone: string; signature: string }>();
  const tone = isTone(b.tone) ? b.tone : isTone(settings?.default_tone) ? settings.default_tone : "warm";
  if ((await draftsToday(db, accountId)) >= DAILY_DRAFT_LIMIT) {
    return c.json({ error: `Today's ${DAILY_DRAFT_LIMIT} free drafts are used up. More tomorrow, or write this one yourself.` }, 429);
  }
  type Row = Record<string, string | null>;
  const [history, unit] = await Promise.all([
    db.prepare("SELECT role, body, sent_at FROM messages WHERE conversation_id = ? AND account_id = ? ORDER BY sent_at, created_at").bind(conv.id, accountId).all<{ role: "guest" | "host" | "system"; body: string; sent_at: string }>(),
    conv.property_id ? db.prepare("SELECT * FROM properties WHERE id = ? AND account_id = ?").bind(conv.property_id, accountId).first<Row>() : Promise.resolve(null),
  ]);
  // The unit's house (rules + shared facts) and its sibling units, so upsells can name them.
  const [group, siblings] = unit?.group_id
    ? await Promise.all([
        db.prepare("SELECT * FROM property_groups WHERE id = ? AND account_id = ?").bind(unit.group_id, accountId).first<Row>(),
        db.prepare("SELECT * FROM properties WHERE group_id = ? AND account_id = ? AND id != ? ORDER BY created_at").bind(unit.group_id, accountId, unit.id).all<Row>().then((r) => r.results),
      ])
    : [null, []];
  const mediaIds = unit
    ? (await db.prepare("SELECT id FROM media WHERE account_id = ? AND property_id = ? AND status = 'ready'").bind(accountId, unit.id).all<{ id: string }>()).results.map((r) => r.id)
    : [];
  try {
    const out = await writeDraft(c.env.AI, c.env.DRAFT_MODEL, {
      hostName: settings?.host_name ?? "",
      hostLanguage: settings?.host_language ?? "en",
      signature: settings?.signature ?? "",
      tone,
      instructions: text(b.instructions, 1000),
      platform: conv.platform,
      status: conv.status,
      guestName: conv.guest_name,
      checkIn: conv.check_in,
      checkOut: conv.check_out,
      unit,
      group,
      siblings,
      history: history.results,
      deskHost: new URL(c.req.url).hostname,
      mediaIds,
    }, (c.env.DRAFT_THINKING as string) === "on");
    const id = newId("draft");
    const meta = { notes: out.notes, tags: out.tags, better_unit: out.better_unit, better_reason: out.better_reason, checks: out.checks };
    // The AI's tags join the chat's keyword tags (keyword tags first, at most 4).
    const tags = JSON.stringify(mergeTags(parseTags(conv.tags), out.tags));
    await db.batch([
      db.prepare("INSERT INTO drafts (id, account_id, conversation_id, tone, instructions, guest_language, reply, reply_host_language, model, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, accountId, conv.id, tone, text(b.instructions, 1000), out.guest_language, out.reply, out.reply_host_language, out.model, JSON.stringify(meta)),
      db.prepare("INSERT INTO usage_events (id, account_id, kind, input_tokens, output_tokens) VALUES (?, ?, 'draft', ?, ?)")
        .bind(newId("use"), accountId, out.input_tokens, out.output_tokens),
      db.prepare("UPDATE conversations SET tags = ? WHERE id = ? AND account_id = ?").bind(tags, conv.id, accountId),
    ]);
    return c.json({ draft: { id, tone, guest_language: out.guest_language, reply: out.reply, reply_host_language: out.reply_host_language, ...meta }, tags: JSON.parse(tags) });
  } catch (e) {
    if (e instanceof DraftError) return c.json({ error: e.message }, e.status);
    throw e;
  }
});

// Records the host's reply. In the test phase nothing is delivered: delivered stays 0.
app.post("/conversations/:id/send", async (c) => {
  const accountId = c.get("accountId");
  const conv = await loadConversation(c.env.DB, accountId, c.req.param("id"));
  if (!conv) return c.json({ error: "Conversation not found." }, 404);
  const b = await c.req.json<{ body?: string; body_host_language?: string }>();
  const body = text(b.body, 8000).trim();
  if (!body) return c.json({ error: "The reply is empty." }, 400);
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO messages (id, account_id, conversation_id, role, body, body_host_language, source, delivered, sent_at) VALUES (?, ?, ?, 'host', ?, ?, 'desk', 0, ?)")
      .bind(newId("msg"), accountId, conv.id, body, text(b.body_host_language, 8000).trim() || null, now),
    c.env.DB.prepare("UPDATE conversations SET needs_reply = 0, unread = 0, last_message_at = ?, last_preview = ?, updated_at = ? WHERE id = ? AND account_id = ?")
      .bind(now, body.slice(0, 160), now, conv.id, accountId),
  ]);
  return c.json({ ok: true, delivered: false, test_mode: !SENDING_ENABLED });
});

// Paste a message by hand (for chats that never reached email, e.g. some Booking.com messages).
app.post("/conversations/:id/messages", async (c) => {
  const accountId = c.get("accountId");
  const conv = await loadConversation(c.env.DB, accountId, c.req.param("id"));
  if (!conv) return c.json({ error: "Conversation not found." }, 404);
  const b = await c.req.json<{ role?: string; body?: string }>();
  const role = b.role === "host" ? "host" : "guest";
  const body = text(b.body, 8000).trim();
  if (!body) return c.json({ error: "The message is empty." }, 400);
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO messages (id, account_id, conversation_id, role, body, source, delivered, sent_at) VALUES (?, ?, ?, ?, ?, 'manual', 0, ?)")
      .bind(newId("msg"), accountId, conv.id, role, body, now),
    c.env.DB.prepare(`UPDATE conversations SET needs_reply = CASE WHEN ? = 'guest' THEN 1 ELSE 0 END, last_message_at = ?, last_preview = ?, updated_at = ? WHERE id = ? AND account_id = ?`)
      .bind(role, now, body.slice(0, 160), now, conv.id, accountId),
  ]);
  return c.json({ ok: true });
});

// ─── Photos and videos (worker/media.ts) ────────────────────────────────────

app.route("/", mediaApi);

// ─── Test lab ───────────────────────────────────────────────────────────────

app.get("/test/scenarios", (c) => c.json({ scenarios: SCENARIOS.map(({ id, label, platform }) => ({ id, label, platform })) }));

app.post("/test/load", async (c) => {
  const accountId = c.get("accountId");
  const b = await c.req.json<{ scenario?: string; property_id?: string }>();
  const scenario = SCENARIOS.find((s) => s.id === b.scenario);
  if (!scenario) return c.json({ error: "Unknown test scenario." }, 400);
  const prop = b.property_id
    ? await c.env.DB.prepare("SELECT name, airbnb_title, booking_title FROM properties WHERE id = ? AND account_id = ?").bind(b.property_id, accountId).first<{ name: string; airbnb_title: string; booking_title: string }>()
    : null;
  const listingTitle = (scenario.platform === "airbnb" ? prop?.airbnb_title : prop?.booking_title) || prop?.name || "Test apartment";
  const emails = scenario.emails({ now: new Date(), listingTitle, hostEmail: "host@cohostai.test" });
  const results = [];
  for (const raw of emails) results.push(await ingestRawEmail(c.env.DB, accountId, raw, true));
  return c.json({ results: results.map(({ status, reason, conversationId, added }) => ({ status, reason, conversationId, added })) });
});

app.post("/test/raw", async (c) => {
  const b = await c.req.json<{ raw?: string }>();
  const raw = text(b.raw, 500_000);
  if (!raw.trim()) return c.json({ error: "Paste the full email source." }, 400);
  const r = await ingestRawEmail(c.env.DB, c.get("accountId"), raw, true);
  return c.json({ status: r.status, reason: r.reason, conversationId: r.conversationId, added: r.added, parsed: r.parsed });
});

app.post("/test/reset", async (c) => {
  const accountId = c.get("accountId");
  const sub = "SELECT id FROM conversations WHERE account_id = ? AND is_test = 1";
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM drafts WHERE account_id = ? AND conversation_id IN (${sub})`).bind(accountId, accountId),
    c.env.DB.prepare(`DELETE FROM messages WHERE account_id = ? AND conversation_id IN (${sub})`).bind(accountId, accountId),
    c.env.DB.prepare("DELETE FROM conversations WHERE account_id = ? AND is_test = 1").bind(accountId),
    c.env.DB.prepare("DELETE FROM inbound_emails WHERE account_id = ? AND is_test = 1").bind(accountId),
  ]);
  return c.json({ ok: true });
});

app.notFound((c) => c.json({ error: "Not found." }, 404));
app.onError((err, c) => {
  console.error("desk error", err);
  return c.json({ error: "Something went wrong on the desk." }, 500);
});

// /m/<id>: the public photo and video pages guests open (no login). Everything else is the desk API.
const site = new Hono<AppEnv>();
site.route("/", mediaPublic);
site.route("/", app);
site.notFound((c) => c.json({ error: "Not found." }, 404));
site.onError((err, c) => {
  console.error("desk error", err);
  return c.json({ error: "Something went wrong on the desk." }, 500);
});

export default {
  fetch: site.fetch,
} satisfies ExportedHandler<Env>;
