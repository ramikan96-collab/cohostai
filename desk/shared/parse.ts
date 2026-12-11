// Turns one Airbnb or Booking.com notification email into structured data.
// Ported from the May 2026 Supabase `receive-emails` function, made pure (no I/O, `now` injected)
// so it runs the same in the Worker and in tests.

export type Platform = "airbnb" | "booking";
export type ConversationStatus = "inquiry" | "booked" | "canceled" | "review" | "done";

export interface EmailInput {
  subject: string;
  from: string; // full From header, e.g. `"Noa through Booking.com" <123-abc@guest.booking.com>`
  replyTo: string; // Reply-To address only, may be empty
  text: string; // decoded text/plain body
  messageId: string;
}

export interface ParsedEmail {
  platform: Platform | null;
  kind: "message" | "event" | "skip";
  reason?: string; // why it was skipped
  guestName: string;
  listingTitle: string;
  checkIn: string | null; // YYYY-MM-DD
  checkOut: string | null;
  bookingNumber: string | null;
  replyTo: string | null;
  messages: string[]; // guest message texts, oldest first
  systemMessage: string | null;
  status: ConversationStatus | null; // status this email moves the conversation to
}

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

const iso = (d: Date) => d.toISOString().slice(0, 10);

function emptyResult(platform: Platform | null): ParsedEmail {
  return {
    platform, kind: "skip", guestName: "", listingTitle: "", checkIn: null, checkOut: null,
    bookingNumber: null, replyTo: null, messages: [], systemMessage: null, status: null,
  };
}

function skip(platform: Platform | null, reason: string): ParsedEmail {
  return { ...emptyResult(platform), reason };
}

export function titleCase(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((w) => (w === w.toUpperCase() && /[A-Z]/.test(w) ? w[0] + w.slice(1).toLowerCase() : w))
    .join(" ");
}

// "May 30" -> a date in the reference year, or next year if that date is long past.
export function parseMonthDay(raw: string, now: Date): string | null {
  const m = raw.trim().match(/^([A-Za-z]+)\.?\s+(\d{1,2})$/);
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase().slice(0, 3)];
  if (month === undefined) return null;
  const date = new Date(Date.UTC(now.getUTCFullYear(), month, parseInt(m[2], 10)));
  if (now.getTime() - date.getTime() > 14 * 24 * 60 * 60 * 1000) {
    date.setUTCFullYear(date.getUTCFullYear() + 1);
  }
  return iso(date);
}

// "Sunday, May 17, 2026", "Sun, May 17, 2026", "May 17 2026", "12 May 2025"
export function parseFullDate(raw: string): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/^[A-Za-z]+,\s*/, "").trim();
  const m1 = cleaned.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m1) {
    const mo = MONTHS[m1[1].toLowerCase().slice(0, 3)];
    if (mo !== undefined) return iso(new Date(Date.UTC(+m1[3], mo, +m1[2])));
  }
  const m2 = cleaned.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (m2) {
    const mo = MONTHS[m2[2].toLowerCase().slice(0, 3)];
    if (mo !== undefined) return iso(new Date(Date.UTC(+m2[3], mo, +m2[1])));
  }
  return null;
}

function stripLinesEqualTo(text: string, value: string): string {
  if (!value || !text) return text;
  const v = value.toLowerCase();
  return text.split("\n").filter((l) => l.trim().toLowerCase() !== v).join("\n").trim();
}

// Airbnb appends "Automatically translated from original message:" + the original.
// We keep the guest's own words (the original); Claude translates for the host anyway.
function keepOriginalLanguage(text: string): string {
  const marker = /automatically translated from original message:?/i;
  const idx = text.search(marker);
  if (idx === -1) return text.trim();
  const original = text.slice(idx).replace(marker, "").trim();
  return original || text.slice(0, idx).trim();
}

function normalize(body: string): string {
  return body
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

// The real address is the LAST <...> in the header: a display name can itself contain
// "<x@guest.booking.com>" to pose as Booking.com. Real email ingest must still check the
// envelope sender and SPF/DKIM before trusting the domain (see the spec).
export function addressOf(header: string): string {
  const all = [...header.matchAll(/<([^<>]+)>/g)];
  const addr = all.length ? all[all.length - 1][1] : header;
  return addr.trim().toLowerCase();
}

export function detectPlatform(from: string): Platform | null {
  const addr = addressOf(from);
  if (/@([a-z0-9-]+\.)*airbnb\.com$/.test(addr)) return "airbnb";
  if (/@([a-z0-9-]+\.)*booking\.com$/.test(addr)) return "booking";
  return null;
}

// ─── Airbnb ─────────────────────────────────────────────────────────────────

export function parseAirbnb(email: EmailInput, now: Date): ParsedEmail {
  const subject = email.subject.trim();
  const body = normalize(email.text);
  const r = emptyResult("airbnb");
  if (/@reply\.airbnb\.com$/i.test(email.replyTo.trim())) r.replyTo = email.replyTo.trim().toLowerCase();

  // Hard skips: money, admin and reminders that need no reply.
  if (/payout|tax form|your earnings|invoice|receipt/i.test(subject)) return skip("airbnb", "billing");
  if (/your reservation change was accepted/i.test(subject)) return skip("airbnb", "change accepted");
  if (/chance to review|write a review for/i.test(subject)) return skip("airbnb", "review prompt");
  if (/^inquiry for\s+/i.test(subject) && !r.replyTo) return skip("airbnb", "automated mirror");

  if (/^pending:/i.test(subject)) {
    r.kind = "event";
    const m = body.match(/respond to\s+(.+?)['’]s\s+request/i);
    if (m) r.guestName = m[1].trim();
    r.systemMessage = r.guestName
      ? `${titleCase(r.guestName)} is asking for pre-approval. Respond in the Airbnb app.`
      : "Pre-approval request. Respond in the Airbnb app.";
  } else if (/cancellation request/i.test(subject)) {
    r.kind = "event";
    r.systemMessage = "Cancellation request received.";
  } else if (/^reservation confirmed/i.test(subject)) {
    r.kind = "event";
    const m = subject.match(/reservation confirmed\s*[-–]\s*(.+?)\s+arrives\s+([A-Za-z]+\.?\s+\d+)/i);
    if (m) {
      r.guestName = m[1].trim().split(/\s+/)[0];
      r.checkIn = parseMonthDay(m[2], now);
    }
    r.systemMessage = "Reservation confirmed.";
    r.status = "booked";
  } else if (/^cancell?ed:|reservation (?:was )?cancell?ed/i.test(subject)) {
    r.kind = "event";
    const m = body.match(/your guest\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)\s+had to cancel/i);
    if (m) r.guestName = m[1].trim();
    r.systemMessage = r.guestName ? `${titleCase(r.guestName)} canceled the reservation.` : "Reservation canceled.";
    r.status = "canceled";
  } else if (/left a .+ review|wrote you a review/i.test(subject)) {
    r.kind = "event";
    const m = subject.match(/^(.+?)\s+(?:left|wrote)\b/i);
    if (m) r.guestName = m[1].trim();
    r.systemMessage = "The guest left you a review. Write yours in the Airbnb app.";
    r.status = "review";
  } else if (/(inquiry|reservation|pre-approval|special offer|message)/i.test(subject)) {
    r.kind = "message";
  } else {
    return skip("airbnb", "not a guest email");
  }

  // Listing title and dates from the subject:
  // "RE: Inquiry for Sunny studio, May 30 – 31" / "... for Sunny studio, Dec 28 – Jan 3, 2027"
  const range = subject.match(/,\s*([A-Za-z]+\.?\s+\d{1,2})\s*[–-]\s*(?:([A-Za-z]+)\.?\s+)?(\d{1,2})(?:,\s*\d{4})?\s*$/);
  const prop = subject.match(/\b(?:for|at)\s+(.+?)(?:,\s*[A-Za-z]+\.?\s+\d{1,2}\s*[–-]|$)/i);
  if (prop && r.kind === "message") r.listingTitle = prop[1].trim();
  if (range) {
    r.checkIn = parseMonthDay(range[1], now);
    const outMonth = range[2] || range[1].split(/\s+/)[0];
    r.checkOut = parseMonthDay(`${outMonth} ${range[3]}`, now);
    if (r.checkIn && r.checkOut && r.checkOut < r.checkIn) {
      const d = new Date(r.checkOut + "T00:00:00Z");
      d.setUTCFullYear(d.getUTCFullYear() + 1);
      r.checkOut = iso(d);
    }
  }

  if (r.kind !== "message") {
    r.guestName = titleCase(r.guestName);
    return r;
  }

  // Guest name: the line right above the "Booker" label.
  const lines = body.split("\n");
  const bookerIdx = lines.findIndex((l) => /^booker$/i.test(l));
  for (let i = bookerIdx - 1; bookerIdx > 0 && i >= 0; i--) {
    if (lines[i]) { r.guestName = lines[i]; break; }
  }
  if (!r.guestName) {
    const m = subject.match(/\bfrom\s+(.+?)(?:\s+for\b|$)/i);
    if (m) r.guestName = m[1].trim();
  }

  // Messages: every block after a "Booker" label, up to the footer or a Host label.
  const footer = body.search(/\n(?:Review inquiry|You can also respond|Reply\n|Get the app)/i);
  const content = footer > -1 ? body.slice(0, footer) : body;
  const parts = content.split(/^Booker$/im);
  for (let i = 1; i < parts.length; i++) {
    let section = parts[i];
    const hostIdx = section.search(/^(?:Co-?host|Host)$/im);
    if (hostIdx > -1) section = section.slice(0, hostIdx);
    // The next block's sender name sits just before the next "Booker"; drop it.
    const cleaned = keepOriginalLanguage(stripLinesEqualTo(section.trim(), r.guestName));
    const withoutLinks = cleaned.replace(/^\[?https?:\/\/\S+\]?\.?$/gm, "").trim();
    if (withoutLinks) r.messages.push(withoutLinks);
  }

  r.guestName = titleCase(r.guestName);
  if (r.messages.length === 0) return { ...r, kind: "skip", reason: "no guest text found" };
  return r;
}

// ─── Booking.com ────────────────────────────────────────────────────────────

const BOOKING_STOP_EXACT = new Set([
  "accept for free", "accept with charges", "subject to availability", "not accepted", "other",
  "reply", "reservation details", "© copyright booking.com", "edit preferences",
]);
const BOOKING_STOP_STARTS = [
  "check-in:", "check-out:", "guest name:", "booking number:", "property name:", "total guests:",
  "total rooms:", "##-", "*booking.com", "© copyright", "reservation details",
];

function bookingMessageText(body: string): string {
  const lines = body.split("\n");
  const saidIdx = lines.findIndex((l) => /\S.*\s+said:\s*$/i.test(l));
  if (saidIdx === -1) return "";
  const out: string[] = [];
  for (let i = saidIdx + 1; i < lines.length; i++) {
    const lower = lines[i].toLowerCase();
    if (BOOKING_STOP_EXACT.has(lower) || BOOKING_STOP_STARTS.some((s) => lower.startsWith(s)) || /^_{5,}$/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join("\n").trim();
}

// "Label: value" on one line, or "Label:" with the value on the next line.
function labelValue(body: string, label: string): string {
  const m = body.match(new RegExp(`^${label}:[ \\t]*([^\\n]*)(?:\\n([^\\n]+))?`, "im"));
  if (!m) return "";
  return (m[1].trim() || (m[2] ?? "").trim());
}

function bookingDate(body: string, label: "in" | "out"): string | null {
  const m = body.match(new RegExp(`^check-?${label}:?[ \\t]*([^\\n]*)(?:\\n([^\\n]+))?`, "im"));
  if (!m) return null;
  return parseFullDate((m[1] || "").trim()) ?? parseFullDate((m[2] || "").trim());
}

export function parseBooking(email: EmailInput): ParsedEmail {
  const subject = email.subject.trim();
  const body = normalize(email.text);
  const fromAddr = addressOf(email.from);
  const r = emptyResult("booking");

  // Guest messages come from <reservation>-<code>@guest.booking.com and accept replies.
  if (/@guest\.booking\.com$/.test(fromAddr)) {
    const subj = subject.match(/we received this message from\s+(.+)/i);
    const fromName = email.from.match(/^"?(.+?)\s+through\s+booking\.com/i);
    r.kind = "message";
    r.guestName = titleCase(((subj?.[1] || fromName?.[1] || "").trim().split(/\s+/)[0]) || "");
    r.replyTo = fromAddr;
    r.bookingNumber = fromAddr.match(/^(\d{6,})-/)?.[1] ?? body.match(/booking number:?\s*(\d{6,})/i)?.[1] ?? null;
    r.listingTitle = labelValue(body, "property name");
    r.checkIn = bookingDate(body, "in");
    r.checkOut = bookingDate(body, "out");
    const text = bookingMessageText(body);
    if (text) r.messages = [text];
    if (r.messages.length === 0) return { ...r, kind: "skip", reason: "no guest text found" };
    return r;
  }

  // System mail from noreply@booking.com: only new bookings and cancellations matter.
  const num = subject.match(/\((\d{6,}),/)?.[1] ?? null;
  const listing = email.text.match(/^\s*Booking\.com\s+(?!online hotel reservations)(.+?)\s*$/m)?.[1]?.trim() ?? "";
  const guest = labelValue(body, "guest name");
  if (/new\s+(?:last-minute\s+)?booking/i.test(subject)) {
    const subjDate = subject.match(/\(\d+,\s*([A-Za-z]+,\s*[A-Za-z]+\s+\d{1,2},?\s*\d{4})\)/)?.[1];
    return {
      ...r, kind: "event", bookingNumber: num, listingTitle: listing,
      guestName: titleCase(guest.split(/\s+/)[0] || ""),
      checkIn: bookingDate(body, "in") ?? (subjDate ? parseFullDate(subjDate) : null),
      checkOut: bookingDate(body, "out"),
      systemMessage: `New booking${num ? " #" + num : ""}.`, status: "booked",
    };
  }
  if (/cancell?ation|cancell?ed/i.test(subject)) {
    return {
      ...r, kind: "event", bookingNumber: num, listingTitle: listing,
      guestName: titleCase(guest.split(/\s+/)[0] || ""),
      checkIn: bookingDate(body, "in"), checkOut: bookingDate(body, "out"),
      systemMessage: "Reservation canceled.", status: "canceled",
    };
  }
  return skip("booking", "booking.com system email");
}

export function parseEmail(email: EmailInput, now: Date = new Date()): ParsedEmail {
  const platform = detectPlatform(email.from);
  if (platform === "airbnb") return parseAirbnb(email, now);
  if (platform === "booking") return parseBooking(email);
  return skip(null, "not from Airbnb or Booking.com");
}

// Which conversation an email belongs to. Booking has a stable reservation number;
// Airbnb does not put one in its emails, so guest + listing + check-in stands in for it.
export function threadKey(p: ParsedEmail): string {
  if (p.platform === "booking" && p.bookingNumber) return `booking:${p.bookingNumber}`;
  const parts = [p.guestName.toLowerCase(), p.listingTitle.toLowerCase(), p.checkIn ?? ""];
  return `${p.platform}:${parts.join("|")}`;
}

// Where a chat opens on its platform, read from the links inside the notification email (text and
// HTML). Only the ids are kept: Booking.com links also carry one-time login tokens (_e, _s, email),
// which must never be stored. Null when the email has no such link.
export function chatLink(platform: Platform, content: string): string | null {
  const s = content.replace(/&amp;/g, "&").replace(/=\r?\n/g, "").replace(/=3D/gi, "=");
  if (platform === "airbnb") {
    const m = /https?:\/\/(?:www\.)?airbnb\.[a-z.]{2,8}\/hosting\/thread\/(\d{4,20})/i.exec(s);
    return m ? `https://www.airbnb.com/hosting/thread/${m[1]}` : null;
  }
  for (const link of s.match(/https?:\/\/admin\.booking\.com\/[^\s"'<>)\]]+/gi) ?? []) {
    const res = /[?&]res_id=(\d{4,20})\b/.exec(link)?.[1];
    const hotel = /[?&]hotel_id=(\d{3,20})\b/.exec(link)?.[1];
    if (res && hotel) return `https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/messaging/inbox.html?res_id=${res}&hotel_id=${hotel}`;
  }
  return null;
}

// Where to go when a chat has no link of its own: the platform's host inbox.
export function inboxLink(platform: Platform): string {
  return platform === "airbnb" ? "https://www.airbnb.com/hosting/inbox" : "https://admin.booking.com/";
}
