// Photos and videos per unit (the old CohostAI's media library, rebuilt on R2).
// The host uploads from the phone; a big file goes up in 8 MB parts through this Worker (no
// storage keys anywhere). The composer's Attach puts a link to /m/<id> in the reply, and the
// guest opens a plain page with the photo or video. Nothing here sends anything to anyone.
import { Hono } from "hono";
import type { AppEnv } from "./auth";
import { MAX_MEDIA_BYTES, MEDIA_TYPES, PART_BYTES, cleanName, matchesType, newMediaId, partCount, partSize } from "../shared/media";

// R2's free tier is 10 GB. Leave room so the account never goes past it.
const ACCOUNT_BYTES = 9 * 1024 * 1024 * 1024;
const ID = /^[0-9a-f]{32}$/;

interface MediaRow {
  id: string;
  property_id: string;
  folder: string;
  name: string;
  kind: "image" | "video";
  content_type: string;
  size: number;
  r2_key: string;
  upload_id: string | null;
  status: "uploading" | "ready";
  created_at: string;
}

const publicItem = (m: MediaRow) => ({
  id: m.id,
  property_id: m.property_id,
  folder: m.folder,
  name: m.name,
  kind: m.kind,
  content_type: m.content_type,
  size: m.size,
  created_at: m.created_at,
  url: `/m/${m.id}`,
  file: `/m/${m.id}/file`,
});

// ─── Host side, behind the desk login (mounted under /api) ─────────────────

export const mediaApi = new Hono<AppEnv>();

async function own(db: D1Database, accountId: string, id: string): Promise<MediaRow | null> {
  if (!ID.test(id)) return null;
  return db.prepare("SELECT * FROM media WHERE id = ? AND account_id = ?").bind(id, accountId).first<MediaRow>();
}

async function removeObject(bucket: R2Bucket, m: MediaRow) {
  if (m.status === "uploading" && m.upload_id) {
    await bucket.resumeMultipartUpload(m.r2_key, m.upload_id).abort().catch(() => {});
  }
  await bucket.delete(m.r2_key);
}

mediaApi.get("/media", async (c) => {
  const accountId = c.get("accountId");
  const propertyId = c.req.query("property_id");
  // Uploads left half-way for a day are cleaned up (phone went to sleep, tab closed).
  const stale = new Date(Date.now() - 86_400_000).toISOString();
  const { results: dead } = await c.env.DB
    .prepare("SELECT * FROM media WHERE account_id = ? AND status = 'uploading' AND created_at < ? LIMIT 20")
    .bind(accountId, stale)
    .all<MediaRow>();
  for (const m of dead) {
    await removeObject(c.env.MEDIA, m).catch(() => {});
    await c.env.DB.prepare("DELETE FROM media WHERE id = ? AND account_id = ?").bind(m.id, accountId).run();
  }
  const { results } = await c.env.DB
    .prepare(
      `SELECT * FROM media WHERE account_id = ? AND status = 'ready' ${propertyId ? "AND property_id = ?" : ""}
       ORDER BY folder, created_at DESC LIMIT 500`,
    )
    .bind(...(propertyId ? [accountId, propertyId] : [accountId]))
    .all<MediaRow>();
  return c.json({ media: results.map(publicItem), part_bytes: PART_BYTES, max_bytes: MAX_MEDIA_BYTES });
});

// Step 1: say what is coming. Big files get a multipart upload.
mediaApi.post("/media", async (c) => {
  const accountId = c.get("accountId");
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const propertyId = typeof b.property_id === "string" ? b.property_id : "";
  const contentType = typeof b.content_type === "string" ? b.content_type : "";
  const size = typeof b.size === "number" && Number.isInteger(b.size) ? b.size : 0;
  const name = cleanName(b.name) || "Photo";
  const folder = cleanName(b.folder, 40);
  const type = MEDIA_TYPES[contentType];
  if (!type) return c.json({ error: "Only photos (JPG, PNG, WebP, GIF, HEIC) and videos (MP4, MOV, WebM) can be added." }, 400);
  if (size < 1) return c.json({ error: "The file is empty." }, 400);
  if (size > MAX_MEDIA_BYTES) return c.json({ error: "The file is over 500 MB. Trim the video or send a shorter one." }, 400);
  const owns = await c.env.DB.prepare("SELECT id FROM properties WHERE id = ? AND account_id = ?").bind(propertyId, accountId).first();
  if (!owns) return c.json({ error: "Property not found." }, 404);
  const used = await c.env.DB.prepare("SELECT coalesce(sum(size), 0) AS n FROM media WHERE account_id = ?").bind(accountId).first<{ n: number }>();
  if ((used?.n ?? 0) + size > ACCOUNT_BYTES) return c.json({ error: "Storage is full (9 GB). Delete old photos or videos first." }, 400);

  const id = newMediaId();
  const key = `${accountId}/${id}`;
  const multipart = partCount(size) > 1;
  const uploadId = multipart ? (await c.env.MEDIA.createMultipartUpload(key, { httpMetadata: { contentType } })).uploadId : null;
  await c.env.DB
    .prepare("INSERT INTO media (id, account_id, property_id, folder, name, kind, content_type, size, r2_key, upload_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, accountId, propertyId, folder, name, type.kind, contentType, size, key, uploadId)
    .run();
  return c.json({ id, parts: partCount(size), part_bytes: PART_BYTES });
});

// Step 2: each part as raw bytes, in order or not. Part 1 must really be the declared type.
mediaApi.put("/media/:id/parts/:n", async (c) => {
  const accountId = c.get("accountId");
  const m = await own(c.env.DB, accountId, c.req.param("id"));
  if (!m) return c.json({ error: "Upload not found." }, 404);
  if (m.status !== "uploading") return c.json({ error: "This file is already uploaded." }, 409);
  const n = Number(c.req.param("n"));
  const expected = Number.isInteger(n) ? partSize(m.size, n) : -1;
  if (expected < 0) return c.json({ error: "Unknown part." }, 400);
  const declared = Number(c.req.header("content-length") ?? "0");
  if (declared && declared !== expected) return c.json({ error: "This part has the wrong size." }, 400);
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.byteLength !== expected) return c.json({ error: "This part has the wrong size." }, 400);
  if (n === 1 && !matchesType(m.content_type, bytes.subarray(0, 16))) {
    return c.json({ error: "This file is not the photo or video it says it is." }, 400);
  }
  if (!m.upload_id) {
    await c.env.MEDIA.put(m.r2_key, bytes, { httpMetadata: { contentType: m.content_type } });
    await c.env.DB.prepare("UPDATE media SET status = 'ready' WHERE id = ? AND account_id = ?").bind(m.id, accountId).run();
    return c.json({ part_number: 1, etag: "", ready: true });
  }
  const part = await c.env.MEDIA.resumeMultipartUpload(m.r2_key, m.upload_id).uploadPart(n, bytes);
  return c.json({ part_number: part.partNumber, etag: part.etag, ready: false });
});

// Step 3 (big files): join the parts.
mediaApi.post("/media/:id/complete", async (c) => {
  const accountId = c.get("accountId");
  const m = await own(c.env.DB, accountId, c.req.param("id"));
  if (!m || !m.upload_id) return c.json({ error: "Upload not found." }, 404);
  if (m.status === "ready") return c.json({ ok: true });
  const b = await c.req.json<{ parts?: { part_number?: unknown; etag?: unknown }[] }>().catch(() => ({}) as { parts?: undefined });
  const parts = (b.parts ?? [])
    .map((p) => ({ partNumber: Number(p.part_number), etag: typeof p.etag === "string" ? p.etag : "" }))
    .filter((p) => Number.isInteger(p.partNumber) && p.etag)
    .sort((a, z) => a.partNumber - z.partNumber);
  const total = partCount(m.size);
  if (parts.length !== total || parts.some((p, i) => p.partNumber !== i + 1)) {
    return c.json({ error: "Some parts are missing. Upload the file again." }, 400);
  }
  const obj = await c.env.MEDIA.resumeMultipartUpload(m.r2_key, m.upload_id).complete(parts);
  if (obj.size !== m.size) {
    await c.env.MEDIA.delete(m.r2_key);
    await c.env.DB.prepare("DELETE FROM media WHERE id = ? AND account_id = ?").bind(m.id, accountId).run();
    return c.json({ error: "The upload came out the wrong size. Try again." }, 400);
  }
  await c.env.DB.prepare("UPDATE media SET status = 'ready', upload_id = NULL WHERE id = ? AND account_id = ?").bind(m.id, accountId).run();
  return c.json({ ok: true });
});

mediaApi.patch("/media/:id", async (c) => {
  const accountId = c.get("accountId");
  const m = await own(c.env.DB, accountId, c.req.param("id"));
  if (!m) return c.json({ error: "File not found." }, 404);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const name = b.name === undefined ? m.name : cleanName(b.name) || m.name;
  const folder = b.folder === undefined ? m.folder : cleanName(b.folder, 40);
  await c.env.DB.prepare("UPDATE media SET name = ?, folder = ? WHERE id = ? AND account_id = ?").bind(name, folder, m.id, accountId).run();
  return c.json({ ok: true });
});

mediaApi.delete("/media/:id", async (c) => {
  const accountId = c.get("accountId");
  const m = await own(c.env.DB, accountId, c.req.param("id"));
  if (!m) return c.json({ error: "File not found." }, 404);
  await removeObject(c.env.MEDIA, m);
  await c.env.DB.prepare("DELETE FROM media WHERE id = ? AND account_id = ?").bind(m.id, accountId).run();
  return c.json({ ok: true });
});

// ─── Guest side: public, no login. Only ready files, only by their unguessable id. ──────

export const mediaPublic = new Hono<{ Bindings: Env }>();

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);

const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "public, max-age=300",
};

function page(title: string, body: string, status = 200) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title><style>
*{box-sizing:border-box;margin:0}html,body{background:#f6f7fa;color:#121426;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Hebrew",sans-serif}
main{max-width:760px;margin:0 auto;padding:max(18px,env(safe-area-inset-top)) 16px max(24px,env(safe-area-inset-bottom))}
header{display:flex;align-items:center;gap:12px;margin:4px 2px 14px}
.mark{width:34px;height:34px;border-radius:10px;background:#5b4fe8;display:grid;place-items:center;flex:none}
.mark svg{width:18px;height:18px}
h1{font-size:17px;font-weight:600;line-height:1.3;word-break:break-word}
p{font-size:13px;color:#6b6f88;margin-top:2px}
.frame{background:#121426;border-radius:16px;overflow:hidden;box-shadow:0 1px 2px rgba(18,20,38,.08),0 12px 32px -12px rgba(18,20,38,.35)}
img,video{display:block;width:100%;height:auto;max-height:80vh;object-fit:contain;background:#121426}
a.full{display:inline-block;margin-top:14px;font-size:14px;font-weight:500;color:#4337c9;text-decoration:none;padding:10px 2px}
.gone{background:#fff;border:1px solid #eceef3;border-radius:16px;padding:28px 20px;text-align:center}
</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, { status, headers: PAGE_HEADERS });
}

const HOUSE = `<span class="mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7M5 10v10h14V10"/></svg></span>`;

async function readyMedia(db: D1Database, id: string): Promise<MediaRow | null> {
  if (!ID.test(id)) return null;
  return db.prepare("SELECT * FROM media WHERE id = ? AND status = 'ready'").bind(id).first<MediaRow>();
}

mediaPublic.get("/m/:id", async (c) => {
  const m = await readyMedia(c.env.DB, c.req.param("id"));
  if (!m) {
    return page("Not available", `<div class="gone"><h1>This photo or video is no longer available</h1><p>Ask your host to send the link again.</p></div>`, 404);
  }
  const src = `/m/${m.id}/file`;
  const media =
    m.kind === "video"
      ? `<video controls playsinline preload="metadata" src="${src}"></video>`
      : `<img src="${src}" alt="${escapeHtml(m.name)}">`;
  const label = m.kind === "video" ? "Open the video on its own" : "Open full size";
  return page(m.name, `<header>${HOUSE}<div><h1>${escapeHtml(m.name)}</h1><p>Shared by your host</p></div></header><div class="frame">${media}</div><a class="full" href="${src}">${label}</a>`);
});

// The file itself, with byte ranges so phones can play and skip through videos.
mediaPublic.get("/m/:id/file", async (c) => {
  const m = await readyMedia(c.env.DB, c.req.param("id"));
  if (!m) return c.text("Not found.", 404);
  let obj: R2ObjectBody | R2Object | null;
  try {
    obj = await c.env.MEDIA.get(m.r2_key, { range: c.req.raw.headers, onlyIf: c.req.raw.headers });
  } catch (e) {
    // Only a bad byte range is the guest's problem; anything else is ours and should be retried.
    if (c.req.header("range") && /range/i.test(String(e))) return new Response("Range not satisfiable.", { status: 416, headers: { "Content-Range": `bytes */${m.size}` } });
    throw e;
  }
  if (!obj) return c.text("Not found.", 404);
  const headers = new Headers({
    "Content-Type": m.content_type,
    "Content-Disposition": `inline; filename="${m.id}.${m.content_type.split("/")[1]?.replace("quicktime", "mov").replace("jpeg", "jpg") ?? "bin"}"`,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Robots-Tag": "noindex, nofollow",
    "Accept-Ranges": "bytes",
    // Short and private: a deleted photo should stop showing soon, and shared caches never keep it.
    "Cache-Control": "private, max-age=3600",
    ETag: obj.httpEtag,
  });
  if (!("body" in obj) || !obj.body) {
    // A failed If-Match / If-Unmodified-Since is a 412; a matching If-None-Match is a 304.
    const precondition = c.req.header("if-match") || c.req.header("if-unmodified-since");
    return new Response(null, { status: precondition ? 412 : 304, headers });
  }
  const range = obj.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (range && c.req.header("range")) {
    const size = obj.size;
    const start = range.suffix !== undefined ? Math.max(0, size - range.suffix) : Math.min(Math.max(0, range.offset ?? 0), size);
    const length = Math.max(0, Math.min(range.suffix !== undefined ? size - start : (range.length ?? size - start), size - start));
    if (length === 0) {
      await obj.body.cancel();
      return new Response("Range not satisfiable.", { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    headers.set("Content-Range", `bytes ${start}-${start + length - 1}/${size}`);
    headers.set("Content-Length", String(length));
    return new Response(obj.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(obj.size));
  return new Response(obj.body, { status: 200, headers });
});
