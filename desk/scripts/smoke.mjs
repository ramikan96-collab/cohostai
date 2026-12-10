#!/usr/bin/env node
// End-to-end check of the desk API. Touches only test data (is_test = 1) and resets it at the end.
// Usage: DESK_URL=http://localhost:8788 DESK_PASSCODE=... node scripts/smoke.mjs
// Never prints the passcode.

const BASE = process.env.DESK_URL ?? "http://localhost:8788";
const PASS = process.env.DESK_PASSCODE;
if (!PASS) {
  console.error("Set DESK_PASSCODE (it is not printed).");
  process.exit(2);
}

let cookie = "";
let failures = 0;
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
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures++;
}

const health = await call("/health");
check("health answers, sending is off", health.status === 200 && health.data.sending_enabled === false);
check("locked without login", (await call("/me")).status === 401);
check("wrong passcode refused", (await call("/login", { passcode: "definitely-wrong" })).status === 401);
const evil = await fetch(`${BASE}/api/login`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: "{}" });
check("other websites blocked", evil.status === 403);
check("login works", (await call("/login", { passcode: PASS })).status === 200);

const props = (await call("/properties")).data.properties;
check("properties listed", props.length > 0, props.map((p) => p.name).join(", "));
const pid = props[0].id;

await call("/test/reset", {});
for (const s of ["airbnb-early-checkin", "airbnb-confirmed", "airbnb-hebrew", "booking-turkish", "booking-checkin-request", "booking-new-then-cancel"]) {
  const r = await call("/test/load", { scenario: s, property_id: pid });
  check(`load ${s}`, r.status === 200 && r.data.results.every((x) => x.status === "stored"), r.data?.results?.map((x) => x.status).join("/"));
}
const dup = await call("/test/load", { scenario: "airbnb-early-checkin", property_id: pid });
check("same emails again are not duplicated", dup.data.results.every((x) => x.status === "duplicate"));

const list = (await call("/conversations?view=all")).data.conversations.filter((c) => c.is_test);
check("5 test conversations", list.length === 5, String(list.length));
const emma = list.find((c) => c.guest_name === "Emma");
check("Emma is booked and still needs a reply", emma?.status === "booked" && emma?.needs_reply === 1);
const detail = (await call(`/conversations/${emma.id}`)).data;
check("Emma's chat holds both questions and the confirmation", detail.messages.length === 3);

const sent = await call(`/conversations/${emma.id}/send`, { body: "Smoke test reply" });
check("send is saved, not delivered", sent.status === 200 && sent.data.delivered === false && sent.data.test_mode === true);
const after = (await call(`/conversations/${emma.id}`)).data;
check("after reply: still booked, answered, not delivered", after.conversation.status === "booked" && after.conversation.needs_reply === 0 && after.messages.at(-1).delivered === 0);

const cancel = list.find((c) => c.status === "canceled");
check("Booking new + cancel became one canceled stay", Boolean(cancel));

const draft = await call(`/conversations/${emma.id}/draft`, { tone: "warm" });
if (draft.status === 503 || draft.status === 429) check("draft: AI busy or daily cap, clear message", /busy|allowance|free drafts/i.test(draft.data.error));
else check("draft written in two languages, with self-check notes", draft.status === 200 && draft.data.draft.reply && draft.data.draft.reply_host_language && Array.isArray(draft.data.draft.notes), draft.data?.error ?? "");

await call("/test/reset", {});
check("test data cleared", (await call("/conversations?view=all")).data.conversations.filter((c) => c.is_test).length === 0);
await call("/logout", {});
check("logged out", (await call("/me")).status === 401);

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
