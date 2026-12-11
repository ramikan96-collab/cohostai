// The guest-reply skill's self-check, done in code on every draft. A small free model misses
// some of these, so the desk checks the reply, asks the model to fix what failed once, and
// shows the host anything still wrong. Pure functions: tested in test/checks.test.ts.

import { MEDIA_PATH } from "./media";

export interface CheckContext {
  platform: "airbnb" | "booking";
  booked: boolean;
  // The facts and the host's words: a price or a link in the reply must come from here.
  facts: string;
  // The desk's own host name (cohostai-desk.example.workers.dev): its /m/<id> photo and video
  // links are fine for booked guests.
  deskHost?: string;
  mediaIds?: string[]; // ready photo and video ids of this unit: a desk /m/ link must be one of them
}

const PLATFORM_DOMAIN = { airbnb: /(^|\.)airbnb\.(com|co\.[a-z]{2}|[a-z]{2,3})$/, booking: /(^|\.)booking\.com$/ };
const OTHER_PLATFORM = { airbnb: PLATFORM_DOMAIN.booking, booking: PLATFORM_DOMAIN.airbnb };

// House rule: no em dashes. Ranges keep a plain hyphen, everything else becomes a comma.
export function tidy(text: string): string {
  return text
    .replace(/(\d)\s*[–—]\s*(\d)/g, "$1-$2")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

// What the host must fill in before sending, for example [check-in time].
export function placeholders(reply: string): string[] {
  return [...new Set(reply.match(/\[[^\]\n]{2,60}\]/g) ?? [])];
}

function body(reply: string): string {
  // The text after the greeting ("Hi Emma," / "היי נועה,").
  const firstComma = reply.search(/[,،]/);
  return (firstComma >= 0 && firstComma < 40 ? reply.slice(firstComma + 1) : reply).trim();
}

const PRICE = /(\d[\d,.]*)\s?(?:₪|nis\b|ils\b|shekels?\b|ש["״]ח|שקל|\$|€|usd\b|eur\b|tl\b|lira\b)|(?:₪|\$|€|\bnis|\bils|\busd|\beur)\s?(\d[\d,.]*)/gi;
const DOMAIN = /\b(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})\b(?:\/[^\s)]*)?/gi;
const EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
// International (+972 ...) or Israeli (05x-xxx-xxxx, (053) 437..., 09-xxx-xxxx) numbers.
// Dates like 2026-12-14 or 05.12.2026 do not match.
const PHONE = /\+\d[\d\s.()-]{8,}\d|(?:\(0\d{1,2}\)|\b0\d{1,2})(?:[\s.-]?\d){7}\b/;
const EMOJI = /\p{Extended_Pictographic}/gu;

export function checkReply(reply: string, ctx: CheckContext): string[] {
  const problems: string[] = [];
  const text = reply.trim();
  if (!text) return ["The reply is empty."];

  const comma = text.search(/[,،]/);
  if (comma < 0 || comma > 40) problems.push('It does not open with a greeting and the guest\'s first name, like "Hi Emma,".');

  const rest = body(text);
  if (/^I\b/.test(rest)) problems.push('The first sentence starts with "I".');
  if (/^(great|certainly|of course|wonderful|sure|absolutely)\b/i.test(rest)) problems.push("It opens with a filler word (Great, Certainly, Of course, Sure).");

  // Paragraphs: blocks of real text. The greeting and a one-sentence closing do not count.
  const blocks = text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const last = blocks[blocks.length - 1] ?? "";
  if (blocks.length > 1 && last.length < 100 && !/[.!?。]\s+\S/.test(last)) blocks.pop();
  const paragraphs = blocks.filter((b) => b.length > 45);
  if (paragraphs.length > 2) problems.push(`It has ${paragraphs.length} paragraphs; keep it to 2 short ones.`);

  const emoji = text.match(EMOJI)?.length ?? 0;
  if (emoji > 2) problems.push(`It has ${emoji} emoji; use 2 at most.`);

  const facts = ctx.facts.toLowerCase();
  // Only amounts the facts give as prices (a taxi fare, say), not any number in the facts.
  const knownPrices = new Set([...ctx.facts.matchAll(PRICE)].map((m) => (m[1] ?? m[2] ?? "").replace(/[,.]/g, "")));
  for (const m of text.matchAll(PRICE)) {
    const n = (m[1] ?? m[2] ?? "").replace(/[,.]/g, "");
    if (!knownPrices.has(n)) {
      problems.push("It names a price that is not in the facts. Never quote a price: ask the guest to send a request for their dates.");
      break;
    }
  }

  for (const m of text.matchAll(DOMAIN)) {
    const domain = m[1].toLowerCase();
    const link = m[0].toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[.,;:!?]+$/, "");
    if (ctx.deskHost && domain === ctx.deskHost.toLowerCase() && MEDIA_PATH.test(link)) {
      if (!ctx.booked) {
        problems.push("It has a photo or video link before the guest has booked. Airbnb hides links until the booking is confirmed.");
        break;
      }
      const id = link.match(/\/m\/([0-9a-f]{32})/)?.[1];
      if (ctx.mediaIds && (!id || !ctx.mediaIds.includes(id))) {
        problems.push("It links to a photo or video that is not in this unit's library. Attach one from the paperclip instead.");
        break;
      }
      continue;
    }
    if (link.includes("/") && !facts.includes(link)) {
      problems.push(`It has a link that is not in the facts (${link}). Copy listing links exactly as given.`);
      break;
    }
    if (OTHER_PLATFORM[ctx.platform].test(domain)) {
      problems.push(`It links to ${domain}, another platform. Only link to ${ctx.platform === "airbnb" ? "Airbnb" : "Booking.com"}.`);
      break;
    }
    if (!ctx.booked && !PLATFORM_DOMAIN[ctx.platform].test(domain)) {
      problems.push(`It links to ${domain} before the guest has booked. Before booking, only link to the guest's platform.`);
      break;
    }
  }
  if (!ctx.booked && EMAIL.test(text)) problems.push("It gives an email address before the guest has booked.");
  if (!ctx.booked && PHONE.test(text.replace(PRICE, ""))) problems.push("It gives a phone number before the guest has booked.");

  return problems;
}

// The house rules a draft was checked against, for the stay panel: each with pass or fail.
export function checkSummary(problems: string[], ctx: Pick<CheckContext, "platform" | "booked">): { label: string; ok: boolean }[] {
  const failed = (re: RegExp) => problems.some((p) => re.test(p));
  const platform = ctx.platform === "airbnb" ? "Airbnb" : "Booking.com";
  const rows = [
    { label: "Greets the guest by name", ok: !failed(/greeting|starts with "I"|filler/i) },
    { label: "Short: 2 paragraphs at most", ok: !failed(/paragraph/i) },
    { label: "No price quoted", ok: !failed(/price/i) },
    { label: ctx.booked ? "Links checked" : `Links only to ${platform}`, ok: !failed(/link/i) },
    { label: "2 emoji at most", ok: !failed(/emoji/i) },
  ];
  if (!ctx.booked) rows.push({ label: "No phone or email before booking", ok: !failed(/phone number|email address/i) });
  return rows;
}
