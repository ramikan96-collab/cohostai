// Bundled only when the KASA calendar repo is on this machine (see vite.config.ts). It runs the
// calendar's own read and merge code, so the desk shows exactly the stays the calendar shows.
// `db` is the desk's read-only wrapper: loadAll() only SELECTs, and anything else is refused.
// No money leaves this file: worker/kasa.ts keeps names, dates and the host's notes only.
import { loadAll } from "kasa-calendar-source/worker/db";
import { mergeStays } from "kasa-calendar-source/worker/merge";

export const available = true;

export async function readStays(db: D1Database, today: string): Promise<{ stays: unknown[] }> {
  const loaded = await loadAll(db);
  const merged = mergeStays({ ...loaded.input, today });
  return {
    stays: merged.stays.map((s) => ({
      id: s.id,
      unitId: s.unitId,
      channel: s.channel,
      kind: s.kind,
      guest: s.guest,
      checkIn: s.checkIn,
      checkOut: s.checkOut,
      nights: s.nights,
      checkOutKnown: s.checkOutKnown,
      ref: s.ref,
      extras: s.extras,
    })),
  };
}
