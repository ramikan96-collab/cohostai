// Runs the generated Gmail script against fake Google services: windows, repeats, retries, switch-off.
import { describe, expect, it } from "vitest";
import { mailboxScript } from "../src/lib/mailbox-script";
const checks: [string, boolean][] = [];
const ok = (n: string, c: boolean, _x?: unknown) => { checks.push([n, c]); };
const NOW = 1_765_000_000;
function world(mail: { id: string; at: number; from: string }[], respond: (body: any) => number) {
  const props: Record<string, string> = {}; const cache: Record<string, string> = {}; let triggers = 1; const posts: any[] = [];
  const msg = (m: any) => ({ getId: () => m.id, getDate: () => new Date(m.at * 1000), getFrom: () => m.from, getRawContent: () => `raw-${m.id}`, getSubject: () => `s-${m.id}` });
  const g: any = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => props[k] ?? null, setProperty: (k: string, v: string) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: (k: string) => cache[k] ?? null, put: (k: string, v: string) => { cache[k] = v; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    ScriptApp: { getProjectTriggers: () => Array.from({ length: triggers }, () => ({ getHandlerFunction: () => "sync" })), deleteTrigger: () => { triggers--; }, newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => { triggers++; } }) }) }) },
    Logger: { log: () => {} },
    GmailApp: {
      search: (q: string, start: number, n: number) => {
        const a = Number(/after:(\d+)/.exec(q)![1]), b = Number(/before:(\d+)/.exec(q)![1]);
        return mail.filter((m) => m.at > a && m.at < b).slice(start, start + n).map((m) => [m]);
      },
      getMessagesForThreads: (ts: any[]) => ts.map((t) => t.map(msg)),
    },
    UrlFetchApp: { fetch: (_u: string, o: any) => { const body = JSON.parse(o.payload); posts.push(body); const code = respond(body); return { getResponseCode: () => code }; } },
  };
  const run = (fn: string) => {
    const realNow = Date.now; Date.now = () => NOW * 1000 + (g.__tick = (g.__tick ?? 0) + 1);
    try { return new Function(...Object.keys(g).filter((k) => !k.startsWith("__")), `${mailboxScript("https://d", "K".repeat(43))}\nreturn ${fn}();`)(...Object.keys(g).filter((k) => !k.startsWith("__")).map((k) => g[k])); }
    finally { Date.now = realNow; }
  };
  return { props, posts, run, triggers: () => triggers };
}
const mail = Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, at: NOW - 29 * 86400 + i * 60000, from: i % 2 ? "Airbnb <automated@airbnb.com>" : "x@guest.booking.com" }))
  .concat([{ id: "own", at: NOW - 3600, from: "host@gmail.com" }]);
// 1. first run brings all 40, oldest first, skips the host's own mail
let w = world(mail, () => 200);
const n1 = w.run("sync");
const raws = w.posts.filter((p) => p.raw).map((p) => p.raw);
ok("first run hands over all 40 Airbnb/Booking emails", n1 === 40 && raws.length === 40, `${n1}`);
ok("oldest first", raws[0] === "raw-m0" && raws[39] === "raw-m39");
ok("checks in at the end", w.posts.at(-1).ping === true);
ok("reads up to now", Number(w.props.LAST_SYNC) === NOW);
// 2. second run: nothing new, nothing re-sent
w.posts.length = 0;
const n2 = w.run("sync");
ok("second run sends nothing again", n2 === 0 && w.posts.filter((p) => p.raw).length === 0);
// 3. one email the desk keeps failing on (desk up): retried, then skipped after 3 runs
w = world(mail.slice(0, 3), (b) => (b.raw === "raw-m1" ? 500 : 200));
w.run("sync");
ok("a failing email holds its window", w.props.LAST_SYNC !== String(NOW));
w.run("sync"); w.run("sync");
ok("after 3 tries it is skipped and reading moves on", w.props.LAST_SYNC === String(NOW), w.props.FAILS);
// 4. desk down: throws, does not move on, does not count
w = world(mail.slice(0, 3), () => 503);
let threw = false; try { w.run("sync"); } catch { threw = true; }
ok("desk down: run fails and keeps its place", threw && Number(w.props.LAST_SYNC ?? 0) <= mail[0].at && !w.props.FAILS, w.props.LAST_SYNC);
// 5. old key: switches itself off
w = world(mail.slice(0, 3), () => 401);
threw = false; try { w.run("sync"); } catch { threw = true; }
ok("refused key: the copy switches itself off", threw && w.triggers() === 0);
// 6. an email exactly on a window edge is not lost
w = world([{ id: "edge", at: NOW - 30 * 86400 + 86400, from: "a@airbnb.com" }], () => 200);
ok("email on a window edge is handed over", w.run("sync") === 1);
describe("the Gmail mailbox script", () => {
  for (const [name, pass] of checks) it(name, () => expect(pass).toBe(true));
});
