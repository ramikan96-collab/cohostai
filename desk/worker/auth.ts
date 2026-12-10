import type { Context, Next } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";

export const SESSION_COOKIE = "desk_session";
const SESSION_DAYS = 30;
const MAX_FAILURES = 5; // per IP (IPv6: per /64) per 15 minutes
// No global cap on purpose: it would let anyone lock the host out. Spread-out guessing is
// handled by counting IPv6 attackers per /64 network and by the passcode length. Rami chose
// 8 characters minimum (2026-12-10); the 5-tries limit makes up some of the difference.
const MIN_PASSCODE = 8;

// Single-host phase: the passcode unlocks Rami's account. Sign-up for other hosts comes later.
export const DEFAULT_ACCOUNT_ID = "acc_rami";

export type AppEnv = { Bindings: Env; Variables: { accountId: string } };

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Constant-time comparison of two strings via their hashes.
async function safeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return diff === 0 && ha.length === hb.length;
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// The address failures are counted against: the IPv4 address, or the IPv6 /64 network, since
// one IPv6 customer can rotate through billions of addresses inside their /64.
export function rateKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return `${full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

const clientIp = (c: Context<AppEnv>) => rateKey(c.req.header("cf-connecting-ip") ?? "local");

export async function login(c: Context<AppEnv>) {
  const db = c.env.DB;
  const ip = clientIp(c);
  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  const expected = c.env.DESK_PASSCODE;
  if (!expected || expected.length < MIN_PASSCODE) {
    return c.json({ error: `The desk passcode is not set up yet (it needs at least ${MIN_PASSCODE} characters).` }, 503);
  }

  // Count this attempt before checking the passcode, in one statement, so parallel requests
  // cannot all slip under the limit. The row is removed again if the passcode is right.
  const attempt = await db
    .prepare(
      `INSERT INTO login_failures (ip) SELECT ?
       WHERE (SELECT count(*) FROM login_failures WHERE ip = ? AND created_at > ?) < ?`,
    )
    .bind(ip, ip, since, MAX_FAILURES)
    .run();
  if (!attempt.meta.changes) return c.json({ error: "Too many tries. Wait 15 minutes." }, 429);

  const body = await c.req.json<{ passcode?: string }>().catch(() => ({} as { passcode?: string }));
  if (!body.passcode || !(await safeEqual(body.passcode, expected))) {
    return c.json({ error: "Wrong passcode." }, 401);
  }

  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.batch([
    db.prepare("DELETE FROM login_failures WHERE rowid = ?").bind(attempt.meta.last_row_id),
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(new Date().toISOString()),
    db.prepare("DELETE FROM login_failures WHERE created_at < ?").bind(since),
    db
      .prepare("INSERT INTO sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256Hex(token), DEFAULT_ACCOUNT_ID, expires.toISOString()),
  ]);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
  return c.json({ ok: true });
}

export async function logout(c: Context<AppEnv>) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
}

export async function requireSession(c: Context<AppEnv>, next: Next) {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return c.json({ error: "Not logged in." }, 401);
  const row = await c.env.DB
    .prepare("SELECT account_id FROM sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(await sha256Hex(token), new Date().toISOString())
    .first<{ account_id: string }>();
  if (!row) return c.json({ error: "Not logged in." }, 401);
  c.set("accountId", row.account_id);
  await next();
}

// Writes from the browser must come from the desk's own page (blocks cross-site form posts).
export async function sameOrigin(c: Context<AppEnv>, next: Next) {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const origin = c.req.header("origin");
    if (origin && origin !== new URL(c.req.url).origin) return c.json({ error: "Bad origin." }, 403);
  }
  await next();
}
