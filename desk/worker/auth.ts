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

export type AppEnv = { Bindings: Env; Variables: { accountId: string; sessionExpiresAt: string } };

export async function sha256Hex(value: string): Promise<string> {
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

export function randomToken(): string {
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
  const given = typeof body.passcode === "string" ? body.passcode : "";
  let accountId: string | null = null;
  let capAt: Date | null = null; // a phone code's session ends with the session that made the code
  // A 10-digit phone code from Settings on a logged-in desk: works once, for 10 minutes. Deleting
  // it in the same statement that reads it means two tries with one code cannot both get in.
  const digits = given.replace(/[\s-]/g, "");
  if (/^\d{10}$/.test(digits)) {
    const hit = await db
      .prepare("DELETE FROM login_codes WHERE code_hash = ? AND expires_at > ? RETURNING account_id, session_expires_at")
      .bind(await sha256Hex(`code:${digits}`), new Date().toISOString())
      .first<{ account_id: string; session_expires_at: string }>();
    accountId = hit?.account_id ?? null;
    if (hit) capAt = new Date(hit.session_expires_at);
    // A wrong code counts against every live code, whatever address it came from.
    else
      await db.batch([
        db.prepare("UPDATE login_codes SET wrong = wrong + 1"),
        db.prepare("DELETE FROM login_codes WHERE wrong >= ? OR expires_at < ?").bind(MAX_CODE_GUESSES, new Date().toISOString()),
      ]);
  }
  if (!accountId && given && (await safeEqual(given, expected))) accountId = DEFAULT_ACCOUNT_ID;
  if (!accountId) return c.json({ error: "Wrong passcode or code." }, 401);

  const token = randomToken();
  const full = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  const expires = capAt && capAt < full ? capAt : full;
  await db.batch([
    db.prepare("DELETE FROM login_failures WHERE rowid = ?").bind(attempt.meta.last_row_id),
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(new Date().toISOString()),
    db.prepare("DELETE FROM login_failures WHERE created_at < ?").bind(since),
    db
      .prepare("INSERT INTO sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256Hex(token), accountId, expires.toISOString()),
  ]);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    maxAge: Math.max(60, Math.floor((expires.getTime() - Date.now()) / 1000)),
  });
  return c.json({ ok: true });
}

const CODE_MINUTES = 10;
const MAX_CODE_GUESSES = 500; // wrong code tries, from anywhere, before a live code is thrown away

// A one-time 10-digit code that logs another device (the host's phone) into this account.
// Only one code is live per account; asking again replaces it.
export async function createLoginCode(c: Context<AppEnv>) {
  const db = c.env.DB;
  const accountId = c.get("accountId");
  // 10 digits: two 5-digit halves, each drawn below a multiple of 10^5 so every code is equally likely.
  const half = () => {
    const buf = new Uint32Array(1);
    do crypto.getRandomValues(buf);
    while (buf[0] >= 4_294_900_000);
    return String(buf[0] % 100_000).padStart(5, "0");
  };
  const code = half() + half();
  const expires = new Date(Date.now() + CODE_MINUTES * 60_000).toISOString();
  await db.batch([
    db.prepare("DELETE FROM login_codes WHERE account_id = ? OR expires_at < ?").bind(accountId, new Date().toISOString()),
    db
      .prepare("INSERT INTO login_codes (code_hash, account_id, expires_at, session_expires_at) VALUES (?, ?, ?, ?)")
      .bind(await sha256Hex(`code:${code}`), accountId, expires, c.get("sessionExpiresAt")),
  ]);
  return c.json({ code, expires_at: expires });
}

export async function logout(c: Context<AppEnv>) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
}

// Logs out every phone and computer of this account, this one included.
export async function logoutEverywhere(c: Context<AppEnv>) {
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE account_id = ?").bind(c.get("accountId")),
    c.env.DB.prepare("DELETE FROM login_codes WHERE account_id = ?").bind(c.get("accountId")),
  ]);
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
}

export async function requireSession(c: Context<AppEnv>, next: Next) {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return c.json({ error: "Not logged in." }, 401);
  const row = await c.env.DB
    .prepare("SELECT account_id, expires_at FROM sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(await sha256Hex(token), new Date().toISOString())
    .first<{ account_id: string; expires_at: string }>();
  if (!row) return c.json({ error: "Not logged in." }, 401);
  c.set("accountId", row.account_id);
  c.set("sessionExpiresAt", row.expires_at);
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
