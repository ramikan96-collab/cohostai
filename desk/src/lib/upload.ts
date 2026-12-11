import { api } from "../api";
import { MAX_MEDIA_BYTES, MEDIA_TYPES, PART_BYTES, partCount, typeOf } from "../../shared/media";

// Uploads one photo or video in 8 MB parts through the desk (no storage keys in the browser).
// Each part is tried up to 3 times, so a shaky phone connection does not lose a long video.
export async function uploadMedia(
  file: File,
  propertyId: string,
  folder: string,
  onProgress: (fraction: number) => void,
): Promise<void> {
  const contentType = typeOf(file.type, file.name);
  if (!MEDIA_TYPES[contentType]) throw new Error(`${file.name}: only photos (JPG, PNG, WebP, GIF, HEIC) and videos (MP4, MOV, WebM).`);
  if (file.size > MAX_MEDIA_BYTES) throw new Error(`${file.name} is over 500 MB. Trim the video first.`);
  const name = file.name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_-]+/g, " ").trim() || "Photo";
  const start = await api<{ id: string; parts: number }>("/media", {
    body: { property_id: propertyId, folder, name, content_type: contentType, size: file.size },
  });
  const parts: { part_number: number; etag: string }[] = [];
  const total = partCount(file.size);
  try {
    for (let n = 1; n <= total; n++) {
      const blob = file.slice((n - 1) * PART_BYTES, Math.min(file.size, n * PART_BYTES));
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetch(`/api/media/${start.id}/parts/${n}`, {
            method: "PUT",
            body: blob,
            headers: { "Content-Type": "application/octet-stream" },
            credentials: "same-origin",
          });
          const data = (await res.json().catch(() => ({}))) as { part_number?: number; etag?: string; error?: string };
          if (!res.ok) {
            // A wrong file type or size will not get better by trying again.
            if (res.status >= 400 && res.status < 500) throw Object.assign(new Error(data.error ?? `Upload failed (${res.status}).`), { final: true });
            throw new Error(data.error ?? `Upload failed (${res.status}).`);
          }
          parts.push({ part_number: data.part_number ?? n, etag: data.etag ?? "" });
          lastError = null;
          break;
        } catch (e) {
          lastError = e;
          if ((e as { final?: boolean }).final) break;
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        }
      }
      if (lastError) throw lastError;
      onProgress(n / total);
    }
    if (total > 1) await api(`/media/${start.id}/complete`, { body: { parts } });
  } catch (e) {
    await api(`/media/${start.id}`, { method: "DELETE" }).catch(() => {});
    throw e;
  }
}
