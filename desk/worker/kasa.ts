// Stays come from the KASA calendar: Rami's own app that merges the Airbnb and Booking.com
// calendars and reservation emails, on the same Cloudflare account (D1 binding KASA_DB).
// The desk only READS it. Every statement goes through readOnly(), which refuses anything
// but a single SELECT, and test/kasa.test.ts fails if KASA_DB is used anywhere else.
//
// The calendar's own merge code (a private repo) is bundled in at build time through the
// "virtual:kasa-bridge" alias in vite.config.ts. Where that repo is missing, a stub is used and
// the desk shows "No calendar connected yet".
import * as bridge from "virtual:kasa-bridge";

export type StayChannel = "airbnb" | "booking" | "direct" | "other";

export interface CalendarStay {
  id: string;
  unitId: string;
  channel: StayChannel;
  kind: "booking" | "block";
  guest: string | null;
  checkIn: string; // YYYY-MM-DD
  checkOut: string; // YYYY-MM-DD, the morning the guest leaves
  nights: number;
  checkOutKnown: boolean;
  ref: string | null;
  guests: number | null;
  pet: boolean;
  parking: boolean;
  earlyCheckIn: string | null;
  lateCheckOut: string | null;
  returning: boolean;
}

export interface CalendarData {
  connected: boolean;
  today: string;
  stays: CalendarStay[];
  error?: string;
}

const WRITE_WORDS = /\b(INSERT|UPDATE|DELETE|REPLACE|UPSERT|DROP|ALTER|CREATE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX|ANALYZE|SAVEPOINT|RELEASE|BEGIN|COMMIT|ROLLBACK)\b/i;

// The SQL with every quoted string, quoted name and comment blanked out, read left to right
// the way SQLite reads it, so "--" inside a string cannot hide what follows. null when a quote
// never closes.
function sqlCode(sql: string): string | null {
  let out = "";
  let i = 0;
  const closers: Record<string, string> = { "'": "'", '"': '"', "`": "`", "[": "]" };
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "-" && sql[i + 1] === "-") {
      const end = sql.indexOf("\n", i);
      i = end < 0 ? sql.length : end;
      out += " ";
    } else if (ch === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end < 0 ? sql.length : end + 2;
      out += " ";
    } else if (closers[ch]) {
      const close = closers[ch];
      let j = i + 1;
      for (;;) {
        const k = sql.indexOf(close, j);
        if (k < 0) return null;
        // A doubled quote inside a string or name is an escaped quote, not the end.
        if (close !== "]" && sql[k + 1] === close) {
          j = k + 2;
          continue;
        }
        i = k + 1;
        break;
      }
      out += " q ";
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

// One plain SELECT (or WITH ... SELECT), no second statement, no write anywhere in it.
// Quoted text is data, not SQL: 'last_ingest' must not trip the word check, but a write
// keyword outside quotes always does.
export function isReadOnlySql(sql: string): boolean {
  const code = sqlCode(sql);
  if (code === null) return false;
  const s = code.trim().replace(/;\s*$/, "");
  if (!/^(SELECT|WITH)\b/i.test(s)) return false;
  if (s.includes(";")) return false;
  return !WRITE_WORDS.test(s);
}

export class ReadOnlyError extends Error {}

// A D1 binding that can only run SELECTs. batch() only takes statements made by this wrapper's
// prepare(), so nothing written elsewhere can slip through it.
export function readOnly(db: D1Database): D1Database {
  const made = new WeakSet<D1PreparedStatement>();
  const track = (stmt: D1PreparedStatement): D1PreparedStatement => {
    made.add(stmt);
    const bind = stmt.bind.bind(stmt);
    stmt.bind = (...values: unknown[]) => track(bind(...values));
    return stmt;
  };
  const refuse = (what: string) => {
    throw new ReadOnlyError(`The KASA calendar is read-only for the desk (${what} refused).`);
  };
  return {
    prepare(sql: string) {
      if (!isReadOnlySql(sql)) refuse(sql.trim().split(/\s+/)[0] ?? "empty statement");
      return track(db.prepare(sql));
    },
    batch(statements: D1PreparedStatement[]) {
      if (!statements.every((s) => made.has(s))) refuse("a statement from outside the read-only wrapper");
      return db.batch(statements);
    },
    exec() {
      return refuse("exec");
    },
    dump() {
      return refuse("dump");
    },
    withSession() {
      return refuse("withSession");
    },
  } as unknown as D1Database;
}

export function todayIn(timeZone = "Asia/Jerusalem", now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

// The bridge's stays, checked field by field: only what the desk shows, never money.
export function toStay(raw: unknown): CalendarStay | null {
  const s = raw as Record<string, unknown> | null;
  if (!s || typeof s !== "object" || !isDate(s.checkIn) || !isDate(s.checkOut) || typeof s.unitId !== "string") return null;
  const x = (s.extras ?? {}) as Record<string, unknown>;
  const channel = ["airbnb", "booking", "direct", "other"].includes(s.channel as string) ? (s.channel as StayChannel) : "other";
  return {
    id: String(s.id ?? `${s.unitId}-${s.checkIn}`),
    unitId: s.unitId,
    channel,
    kind: s.kind === "block" ? "block" : "booking",
    guest: str(s.guest),
    checkIn: s.checkIn,
    checkOut: s.checkOut,
    nights: typeof s.nights === "number" ? s.nights : 0,
    checkOutKnown: s.checkOutKnown !== false,
    ref: str(s.ref),
    guests: typeof x.guests === "number" ? x.guests : null,
    pet: x.pet === true,
    parking: x.parking === true,
    earlyCheckIn: str(x.earlyCheckIn),
    lateCheckOut: str(x.lateCheckOut),
    returning: x.returning === true,
  };
}

let cache: { at: number; data: CalendarData } | null = null;
const CACHE_MS = 3 * 60_000;

export async function calendar(env: { KASA_DB?: D1Database }, now = new Date()): Promise<CalendarData> {
  const today = todayIn("Asia/Jerusalem", now);
  if (!bridge.available || !env.KASA_DB) return { connected: false, today, stays: [] };
  if (cache && now.getTime() - cache.at < CACHE_MS && cache.data.today === today) return cache.data;
  try {
    const out = await bridge.readStays(readOnly(env.KASA_DB), today);
    const stays = (Array.isArray(out?.stays) ? out.stays : []).map(toStay).filter((s): s is CalendarStay => s !== null);
    const data = { connected: true, today, stays };
    cache = { at: now.getTime(), data };
    return data;
  } catch (e) {
    console.warn("kasa calendar read failed:", e instanceof Error ? e.message : "unknown");
    return { connected: false, today, stays: [], error: "The KASA calendar could not be read right now." };
  }
}

export function clearCalendarCache() {
  cache = null;
}

// First name, lower case, accents removed: "Émma Stone" and "emma" match.
function firstName(name: string | null | undefined): string {
  return (name ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim()
    .split(/[\s,]+/)[0]
    ?.replace(/[^\p{L}\p{N}]/gu, "") ?? "";
}

// The calendar stay a chat is about: same unit, same platform, same arrival day and the same
// first name, and only when exactly one stay fits. A wrong match would show a guest the
// booked-only facts (Wi-Fi, arrival steps), so when in doubt there is no match.
export function matchStay(
  conv: { platform: string; guest_name: string; check_in: string | null; booking_number?: string | null },
  unitId: string | null,
  stays: CalendarStay[],
): CalendarStay | null {
  if (!unitId || !conv.check_in) return null;
  const name = firstName(conv.guest_name);
  if (!name || name === "airbnb" || name === "booking") return null;
  // When both sides carry a reservation number, it must be the same one: a name and a day
  // alone could be a different guest.
  const ref = (v: string | null | undefined) => (v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const ours = ref(conv.booking_number);
  const hits = stays.filter(
    (s) =>
      s.kind === "booking" && s.unitId === unitId && s.channel === conv.platform && s.checkIn === conv.check_in && firstName(s.guest) === name &&
      (!ours || !ref(s.ref) || ref(s.ref) === ours),
  );
  return hits.length === 1 ? hits[0] : null;
}

// Chat to stay, both ways unique: a stay that two chats could be ("David" and "David K.", same
// unit, same day) belongs to neither, so the guest who did not book never gets booked-only facts.
export function uniqueMatches<T extends { id: string; platform: string; guest_name: string; check_in: string | null; calendar_unit_id: string | null; booking_number?: string | null }>(
  chats: T[],
  stays: CalendarStay[],
): Map<string, CalendarStay> {
  const byStay = new Map<string, { stay: CalendarStay; chats: string[] }>();
  for (const chat of chats) {
    const stay = matchStay(chat, chat.calendar_unit_id, stays);
    if (!stay) continue;
    const entry = byStay.get(stay.id) ?? { stay, chats: [] };
    entry.chats.push(chat.id);
    byStay.set(stay.id, entry);
  }
  const out = new Map<string, CalendarStay>();
  for (const { stay, chats: ids } of byStay.values()) if (ids.length === 1) out.set(ids[0], stay);
  return out;
}
