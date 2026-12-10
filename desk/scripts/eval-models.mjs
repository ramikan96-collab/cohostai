#!/usr/bin/env node
// Asks the running desk for drafts on a fixed set of test chats and prints them with the
// self-check notes, so free AI models can be compared side by side. Test data only: it loads
// test scenarios, writes drafts (never sends), and resets the test data at the end.
// Usage: DESK_URL=http://localhost:5173 DESK_PASSCODE=... node scripts/eval-models.mjs [label]
// Change DRAFT_MODEL in .dev.vars and restart the desk between runs. Never prints the passcode.

const BASE = process.env.DESK_URL ?? "http://localhost:5173";
const PASS = process.env.DESK_PASSCODE;
if (!PASS) {
  console.error("Set DESK_PASSCODE (it is not printed).");
  process.exit(2);
}
const label = process.argv[2] ?? "model";

// scenario id, unit name, what a good reply does (for the reader, not scored)
const CASES = [
  ["airbnb-early-checkin", "Big Kasa", "English. No early check-in promise, no fee; asks if they need the free parking spot #1."],
  ["airbnb-hebrew", "Small Kasa", "Hebrew. Dog welcome; dog in Small Kasa: offers Big Kasa (fenced garden) with its Airbnb link."],
  ["airbnb-upsell", "Small Kasa", "English. 3 guests + dog + 5 nights: offers Big Kasa with Airbnb link; no price, asks for a request."],
  ["booking-turkish", "Small Kasa", "Turkish. Airport route; no off-platform links before booking; no Private Studio (not on Booking)."],
];

let cookie = "";
async function call(path, body, method) {
  const r = await fetch(`${BASE}/api${path}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: { "content-type": "application/json", cookie, origin: BASE },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = r.headers.get("set-cookie");
  if (sc) cookie = sc.split(";")[0];
  return { status: r.status, data: await r.json().catch(() => null) };
}

if ((await call("/login", { passcode: PASS })).status !== 200) {
  console.error("Login failed.");
  process.exit(1);
}
const props = (await call("/properties")).data.properties;
await call("/test/reset", {});

for (const [scenario, unitName, expect] of CASES) {
  const unit = props.find((p) => p.name === unitName);
  const load = await call("/test/load", { scenario, property_id: unit?.id });
  const convId = load.data?.results?.find((r) => r.conversationId)?.conversationId;
  const t0 = Date.now();
  const d = await call(`/conversations/${convId}/draft`, { tone: "warm" });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n=== [${label}] ${scenario} on ${unitName}  (${secs}s, HTTP ${d.status})`);
  console.log(`want: ${expect}`);
  if (d.status !== 200) {
    console.log(`error: ${d.data?.error}`);
    continue;
  }
  console.log(`--- reply (${d.data.draft.guest_language})\n${d.data.draft.reply}`);
  console.log(`--- host copy\n${d.data.draft.reply_host_language}`);
  console.log(`--- notes: ${d.data.draft.notes?.length ? d.data.draft.notes.join(" | ") : "none"}`);
}

await call("/test/reset", {});
const me = (await call("/me")).data;
console.log(`\nDrafts today: ${me.drafts_today} of ${me.draft_limit}`);
