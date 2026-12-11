// Photos and videos per unit, shared with booked guests as a link to /m/<id>.
// Shared by the Worker (checks every upload) and the page (cuts big files into parts).
// Pure functions: tested in test/media.test.ts.

export type MediaKind = "image" | "video";

// What the desk stores and serves. No SVG or HTML: a served file must never be able to run script.
export const MEDIA_TYPES: Record<string, { kind: MediaKind; family: Family }> = {
  "image/jpeg": { kind: "image", family: "jpeg" },
  "image/png": { kind: "image", family: "png" },
  "image/webp": { kind: "image", family: "webp" },
  "image/gif": { kind: "image", family: "gif" },
  "image/heic": { kind: "image", family: "isobmff" },
  "image/heif": { kind: "image", family: "isobmff" },
  "image/avif": { kind: "image", family: "isobmff" },
  "video/mp4": { kind: "video", family: "isobmff" },
  "video/quicktime": { kind: "video", family: "isobmff" },
  "video/webm": { kind: "video", family: "webm" },
};

export const MAX_MEDIA_BYTES = 500 * 1024 * 1024;
// Uploads go through the Worker in parts (a request body is capped at 100 MB on the free plan).
// R2 needs every part but the last to be the same size, and at least 5 MiB.
export const PART_BYTES = 8 * 1024 * 1024;

type Family = "jpeg" | "png" | "webp" | "gif" | "isobmff" | "webm";

// The file's first bytes say what it really is, whatever its name or declared type.
export function sniff(b: Uint8Array): Family | null {
  const at = (i: number, ...bytes: number[]) => bytes.every((x, k) => b[i + k] === x);
  if (b.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return "jpeg";
  if (b.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (b.length >= 6 && (at(0, 0x47, 0x49, 0x46, 0x38, 0x37, 0x61) || at(0, 0x47, 0x49, 0x46, 0x38, 0x39, 0x61))) return "gif";
  if (b.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "webp";
  if (b.length >= 12 && at(4, 0x66, 0x74, 0x79, 0x70)) return "isobmff"; // ....ftyp: mp4, mov, heic, avif
  if (b.length >= 4 && at(0, 0x1a, 0x45, 0xdf, 0xa3)) return "webm";
  return null;
}

export function matchesType(contentType: string, firstBytes: Uint8Array): boolean {
  const t = MEDIA_TYPES[contentType];
  return Boolean(t) && sniff(firstBytes) === t.family;
}

// Browsers sometimes give no type (HEIC on Windows, MOV on Android): fall back to the extension.
export function typeOf(fileType: string, fileName: string): string {
  if (MEDIA_TYPES[fileType]) return fileType;
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  const byExt: Record<string, string> = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif",
    heic: "image/heic", heif: "image/heif", avif: "image/avif", mp4: "video/mp4", m4v: "video/mp4",
    mov: "video/quicktime", webm: "video/webm",
  };
  return byExt[ext] ?? fileType;
}

export function partCount(size: number): number {
  return Math.max(1, Math.ceil(size / PART_BYTES));
}

// The exact size part n (from 1) must have.
export function partSize(size: number, n: number): number {
  const parts = partCount(size);
  if (n < 1 || n > parts) return -1;
  return n < parts ? PART_BYTES : size - PART_BYTES * (parts - 1);
}

// File and folder names are shown to guests: plain text, short, no path or control characters.
export function cleanName(value: unknown, max = 80): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f<>"`\\/]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

// A link the desk itself made: <desk host>/m/<32 hex>.
export const MEDIA_PATH = /\/m\/[0-9a-f]{32}\b/;

export function newMediaId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((x) => x.toString(16).padStart(2, "0")).join("");
}
