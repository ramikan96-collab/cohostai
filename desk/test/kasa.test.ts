// The KASA calendar is Rami's live booking calendar: the desk must never write to it.
import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { isReadOnlySql, matchStay, readOnly, toStay, todayIn, uniqueMatches, type CalendarStay } from "../worker/kasa";

const root = join(import.meta.dirname, "..");

describe("KASA calendar is read only", () => {
  it("allows plain SELECTs, including the calendar's own reads", () => {
    for (const sql of [
      "SELECT json FROM facts",
      "SELECT id, name, sort, color, hidden, airbnb_names, booking_names FROM units ORDER BY sort, name",
      "SELECT value FROM meta WHERE key = 'last_ingest'",
      "select stay_id, json from edits;",
      "WITH x AS (SELECT 1 AS n) SELECT n FROM x",
      "SELECT updated_at, created_at FROM manual_stays",
    ]) expect(isReadOnlySql(sql), sql).toBe(true);
  });
  it("refuses every kind of write", () => {
    for (const sql of [
      "INSERT INTO facts VALUES (1)",
      "UPDATE units SET name = 'x'",
      "DELETE FROM ledger",
      "REPLACE INTO meta VALUES ('a', 'b')",
      "DROP TABLE facts",
      "ALTER TABLE units ADD x",
      "CREATE TABLE x (a)",
      "PRAGMA writable_schema = 1",
      "ATTACH DATABASE 'x' AS y",
      "SELECT 1; DELETE FROM facts",
      "WITH d AS (DELETE FROM facts RETURNING *) SELECT * FROM d",
      "SELECT * FROM facts /* sneaky */; DROP TABLE facts",
      "  -- comment\n UPDATE units SET hidden = 1",
      // Comment markers inside quotes must not hide what follows (appsec review).
      "WITH a AS (SELECT '--') DELETE FROM t",
      "SELECT '--'; DELETE FROM t",
      "SELECT '/*' AS x; DROP TABLE t /* */",
      'SELECT "--" FROM t; DELETE FROM t',
      "SELECT 'it''s' ; DELETE FROM t",
      "SELECT 'never closed",
      "",
    ]) expect(isReadOnlySql(sql), sql).toBe(false);
  });
  it("keeps quoted text as data", () => {
    for (const sql of ["SELECT 'DELETE' AS word", "SELECT value FROM meta WHERE key = 'last--ingest'", "SELECT 'it''s' AS x", "SELECT [update] FROM t"]) expect(isReadOnlySql(sql), sql).toBe(true);
  });
  it("the wrapper refuses writes, exec, dump and foreign statements before they reach D1", async () => {
    const real = {
      prepare: vi.fn((sql: string) => ({ sql, bind: vi.fn(function (this: unknown) { return { sql, bind: vi.fn() }; }) })),
      batch: vi.fn(async () => []),
      exec: vi.fn(),
      dump: vi.fn(),
    };
    const db = readOnly(real as unknown as D1Database);
    expect(() => db.prepare("DELETE FROM facts")).toThrow(/read-only/);
    expect(() => db.exec("DROP TABLE facts")).toThrow(/read-only/);
    expect(() => db.dump()).toThrow(/read-only/);
    const foreign = real.prepare("DELETE FROM facts") as unknown as D1PreparedStatement;
    expect(() => db.batch([foreign])).toThrow(/read-only/);
    const ok = db.prepare("SELECT json FROM facts");
    await db.batch([ok]);
    expect(real.batch).toHaveBeenCalledTimes(1);
    expect(real.exec).not.toHaveBeenCalled();
    expect(real.dump).not.toHaveBeenCalled();
  });
  it("KASA_DB is only ever touched inside worker/kasa.ts, through readOnly()", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
    const users = [...files(join(root, "worker")), ...files(join(root, "shared")), ...files(join(root, "kasa-bridge"))]
      .filter((f) => /\.(ts|tsx|js)$/.test(f) && !f.endsWith(".d.ts"))
      .filter((f) => /KASA_DB/.test(readFileSync(f, "utf8")));
    expect(users.map((f) => f.slice(root.length + 1))).toEqual(["worker/kasa.ts"]);
    const kasa = readFileSync(join(root, "worker/kasa.ts"), "utf8");
    const uses = kasa.split("\n").filter((line) => /env\.KASA_DB\b/.test(line));
    expect(uses.length).toBeGreaterThan(0);
    // Every line that touches the binding either checks it exists or wraps it in readOnly().
    for (const line of uses) expect(line, line).toMatch(/readOnly\(env\.KASA_DB\)|!env\.KASA_DB\)/);
    expect(kasa.match(/env\.KASA_DB\b/g)?.length).toBe(kasa.match(/readOnly\(env\.KASA_DB\)|!env\.KASA_DB\)/g)?.length);
  });
  it("the bridge never fetches, sends or writes", () => {
    const real = readFileSync(join(root, "kasa-bridge/real.ts"), "utf8").replace(/^\s*\/\/.*$/gm, "");
    expect(real).not.toMatch(/\bfetch\(|refreshStaleFeeds|refreshOneFeed|\.run\(|\.exec\(|INSERT|UPDATE|DELETE/);
    expect(real).not.toMatch(/guestPaid|payout|commission/);
  });
  it("the calendar code bundled into the desk cannot reach the KASA binding on its own", () => {
    // loadAll and mergeStays come from the KASA repo at build time. They must take the database
    // as an argument (the read-only wrapper) and never import the Worker env themselves.
    const dir = process.env.KASA_CALENDAR_DIR ?? join(root, "../../../KASA/calendar-and-pricing/app");
    for (const f of ["worker/db.ts", "worker/merge.ts", "worker/util.ts", "shared/types.ts"]) {
      let src: string;
      try {
        src = readFileSync(join(dir, f), "utf8");
      } catch {
        continue; // the KASA repo is not on this machine: the build uses the stub instead
      }
      expect(src, f).not.toMatch(/cloudflare:workers|\benv\.KASA|\bfetch\(/);
    }
  });
  it("the KASA binding can never get a desk migration", () => {
    const cfg = readFileSync(join(root, "wrangler.jsonc"), "utf8");
    const block = cfg.slice(cfg.indexOf('"KASA_DB"'), cfg.indexOf("}", cfg.indexOf('"KASA_DB"')));
    expect(block).toMatch(/"migrations_dir": "no-migrations-kasa-is-read-only"/);
  });
});

const stay = (over: Partial<CalendarStay>): CalendarStay => ({
  id: "abnb-X", unitId: "small-kasa", channel: "airbnb", kind: "booking", guest: "Emma Stone", checkIn: "2026-12-20", checkOut: "2026-12-23",
  nights: 3, checkOutKnown: true, ref: "X", guests: null, pet: false, parking: false, earlyCheckIn: null, lateCheckOut: null, returning: false, ...over,
});

describe("finding a chat's stay", () => {
  const conv = { platform: "airbnb", guest_name: "Emma", check_in: "2026-12-20" };
  it("a different reservation number on the chat means a different guest", () => {
    expect(matchStay({ ...conv, booking_number: "x" }, "small-kasa", [stay({})])?.id).toBe("abnb-X");
    expect(matchStay({ ...conv, booking_number: "HM-999" }, "small-kasa", [stay({})])).toBeNull();
    expect(matchStay({ ...conv, booking_number: "HM-999" }, "small-kasa", [stay({ ref: null })])?.id).toBe("abnb-X");
  });
  it("a stay two chats could be belongs to neither (code review)", () => {
    const chat = (id: string, guest_name: string) => ({ id, platform: "airbnb", guest_name, check_in: "2026-12-20", calendar_unit_id: "small-kasa" });
    expect([...uniqueMatches([chat("c1", "Emma")], [stay({})]).keys()]).toEqual(["c1"]);
    expect(uniqueMatches([chat("c1", "Emma"), chat("c2", "Emma K.")], [stay({})]).size).toBe(0);
    expect([...uniqueMatches([chat("c1", "Emma"), chat("c2", "Noa")], [stay({})]).keys()]).toEqual(["c1"]);
  });
  it("matches unit, platform, arrival day and first name", () => {
    expect(matchStay(conv, "small-kasa", [stay({})])?.id).toBe("abnb-X");
    expect(matchStay({ ...conv, guest_name: "émma" }, "small-kasa", [stay({})])?.id).toBe("abnb-X");
  });
  it("does not match when anything differs or is unknown", () => {
    expect(matchStay(conv, "big-kasa", [stay({})])).toBeNull();
    expect(matchStay({ ...conv, platform: "booking" }, "small-kasa", [stay({})])).toBeNull();
    expect(matchStay({ ...conv, check_in: "2026-12-21" }, "small-kasa", [stay({})])).toBeNull();
    expect(matchStay({ ...conv, guest_name: "Noa" }, "small-kasa", [stay({})])).toBeNull();
    expect(matchStay({ ...conv, check_in: null }, "small-kasa", [stay({})])).toBeNull();
    expect(matchStay(conv, null, [stay({})])).toBeNull();
    expect(matchStay({ ...conv, guest_name: "Airbnb guest" }, "small-kasa", [stay({ guest: "Airbnb" })])).toBeNull();
    expect(matchStay(conv, "small-kasa", [stay({ guest: null })])).toBeNull();
    expect(matchStay(conv, "small-kasa", [stay({ kind: "block" })])).toBeNull();
  });
  it("two possible stays means no match (a wrong one would share the Wi-Fi)", () => {
    expect(matchStay(conv, "small-kasa", [stay({}), stay({ id: "abnb-Y", guest: "Emma Brown" })])).toBeNull();
  });
});

describe("calendar data", () => {
  it("keeps only the fields the desk shows, never money", () => {
    const s = toStay({ id: "bkg-1", unitId: "big-kasa", channel: "booking", kind: "booking", guest: "Mehmet", checkIn: "2026-12-12", checkOut: "2026-12-14", nights: 2, guestPaid: 900, payout: 700, extras: { guests: 2, pet: true } });
    expect(s).toMatchObject({ id: "bkg-1", guests: 2, pet: true, channel: "booking" });
    expect(JSON.stringify(s)).not.toMatch(/900|700|payout|guestPaid/);
    expect(toStay({ unitId: "x", checkIn: "nope", checkOut: "2026-12-14" })).toBeNull();
  });
  it("uses Israel's date", () => {
    expect(todayIn("Asia/Jerusalem", new Date("2026-12-11T22:30:00Z"))).toBe("2026-12-12");
  });
});
