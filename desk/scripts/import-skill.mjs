#!/usr/bin/env node
// Teaches the desk the guest-reply skill: copies its rules and unit facts into the database.
// The skill folder stays the source of truth. Re-run after editing the skill:
//
//   node scripts/import-skill.mjs --local     (the dev database)
//   node scripts/import-skill.mjs --remote    (the live desk)
//   add --skill <folder> to read a different copy of the skill
//
// Wi-Fi details, the phone number and arrival directions go into "booked only" fields, which
// the AI sees only once a guest has booked. The generated SQL holds those values, so it is
// written to a private temp folder, never printed, and deleted after it runs.

import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const target = args.includes("--remote") ? "--remote" : args.includes("--local") ? "--local" : null;
if (!target) {
  console.error("Say where: --local (dev database) or --remote (live desk).");
  process.exit(1);
}
const skillArg = args.indexOf("--skill");
const SKILL = skillArg >= 0 ? args[skillArg + 1] : join(homedir(), "Desktop/Projects/Tools/skills/browser/guest-reply");

// Which skill file feeds which desk row. Airbnb titles are not in the skill: these are the
// last known ones (2026-11) and only fill an empty field, so edits made in the app are kept.
const GROUP_ID = "grp_goodliving";
const UNITS = [
  { id: "prop_bigkasa", file: "big-kasa.md", heading: "Big Kasa", airbnbTitle: "Bright 2BR, Private Garden, Free Parking" },
  { id: "prop_smallkasa", file: "small-kasa.md", heading: "Small Kasa", airbnbTitle: "Free Parking, Private Studio with Terrace" },
  { id: "prop_studio", file: "private-studio.md", heading: "Private Studio", airbnbTitle: "" },
];

const read = (rel) => readFileSync(join(SKILL, rel), "utf8").replace(/\r\n/g, "\n");
const fail = (msg) => {
  console.error(`Could not read the skill: ${msg}`);
  process.exit(1);
};

// Split a markdown file into { heading: body } by its "## " headings.
function sections(md) {
  const out = {};
  let current = "_intro";
  for (const line of md.split("\n")) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) {
      current = h[1];
      out[current] = "";
    } else {
      out[current] = (out[current] ?? "") + line + "\n";
    }
  }
  for (const k of Object.keys(out)) out[k] = out[k].trim();
  return out;
}

const withoutTitle = (md) => md.replace(/^#\s+.+\n+/, "").trim();
const tidy = (s) => s.replace(/\n{3,}/g, "\n\n").trim();

// ─── Group: rules, shared facts, booked-only facts ─────────────────────────

const skillMd = read("SKILL.md").replace(/^---\n[\s\S]*?\n---\n/, "");
const hostName = skillMd.match(/\*\*Host name used with guests:\*\*\s*(.+)/)?.[1]?.trim() ?? fail("host name line not found");
const phone = skillMd.match(/\*\*Phone:\*\*\s*([+\d][\d\s-]{6,}\d)/)?.[1]?.trim() ?? fail("phone line not found");
const checkInKasas = skillMd.match(/Big Kasa \+ Small Kasa from (\d{1,2}:\d{2})/)?.[1] ?? fail("Kasa check-in time not found");
const checkInStudio = skillMd.match(/Private Studio from (\d{1,2}:\d{2})/)?.[1] ?? fail("Private Studio check-in time not found");
const checkOut = skillMd.match(/\*\*Check-out:\*\*\s*(\d{1,2}:\d{2})/)?.[1] ?? fail("check-out time not found");

let rules = skillMd
  .replace(/\n## Step 5[\s\S]*$/, "") // output format is for the chat skill, the desk has its own
  .replace(/^- \*\*Phone:\*\*.*$/m, "- **Phone:** share only after a booking is confirmed (the number is in the booked-only facts)")
  .replace(/^(Unit facts|Shared facts|Arrival messages):.*$/gm, "")
  .replace(/^Load the unit's reference file.*$/gm, "");
rules = tidy(rules);
if (rules.includes(phone)) fail("phone number still in the rules");

const shared = tidy(withoutTitle(read("references/shared.md")));
const arrival = sections(read("references/arrival-instructions.md"));
// Shelter facts are already in the shared facts, so only the phone and directions go here.
const groupBooked = tidy([`Host phone: ${phone}`, arrival["Navigation"] && `Navigation:\n${arrival["Navigation"]}`].filter(Boolean).join("\n\n"));

// ─── Units ──────────────────────────────────────────────────────────────────

const WIFI_LINE = /^- \*\*WiFi:\*\*.*$/m;

const units = UNITS.map((u) => {
  const md = read(`references/${u.file}`);
  const wifiLine = md.match(WIFI_LINE)?.[0] ?? "";
  const wifiName = wifiLine.match(/Name:\s*([^|]+?)\s*(\||$)/)?.[1] ?? "";
  const wifiPassword = wifiLine.match(/Password:\s*(\S+)/)?.[1] ?? "";
  const knowledge = tidy(withoutTitle(md).replace(WIFI_LINE, "- **WiFi:** given to booked guests only"));
  const parking = md.match(/^- \*\*Parking:\*\*\s*(.+)$/m)?.[1]?.trim() ?? "";
  const bookingTitle = md.match(/^- \*\*Booking\.com:\*\*\s*"([^"]+)"/m)?.[1] ?? "";
  const template = arrival[`${u.heading} - Arrival Template`]?.replace(/```/g, "").trim() ?? "";
  const keys = u.heading === "Private Studio" ? "" : arrival["Keys (Big Kasa and Small Kasa)"] ?? "";
  const bookedOnly = tidy([template && `Arrival message:\n${template}`, keys && `Keys:\n${keys}`].filter(Boolean).join("\n\n"));
  if (!knowledge) fail(`${u.file} is empty`);
  if (wifiPassword && knowledge.includes(wifiPassword)) fail(`${u.file}: Wi-Fi password still in the general facts`);
  return {
    ...u,
    knowledge,
    parking,
    bookingTitle,
    bookedOnly,
    wifiName: /ask host/i.test(wifiLine) ? "" : wifiName,
    wifiPassword: /ask host/i.test(wifiLine) ? "" : wifiPassword,
    checkIn: `from ${u.heading === "Private Studio" ? checkInStudio : checkInKasas}`,
    checkOut: `by ${checkOut}`,
  };
});

// ─── Leak check: nothing booked-only may sit in text every guest's prompt gets ──

const digits = (s) => s.replace(/\D/g, "");
const open = [rules, shared, ...units.map((u) => u.knowledge)];
const secrets = [...units.map((u) => u.wifiPassword).filter(Boolean)];
for (const text of open) {
  if (digits(text).includes(digits(phone))) fail("the phone number is in text that non-booked guests' prompts get");
  for (const s of secrets) if (text.includes(s)) fail("a Wi-Fi password is in text that non-booked guests' prompts get");
  if (/maps\.app\.goo\.gl|waze\.com/i.test(text)) fail("arrival map links are in text that non-booked guests' prompts get");
}

// ─── SQL ────────────────────────────────────────────────────────────────────

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const now = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const sql = [
  `UPDATE property_groups SET host_name = ${q(hostName)}, rules = ${q(rules)}, knowledge = ${q(shared)}, booked_only = ${q(groupBooked)}, updated_at = ${now} WHERE id = ${q(GROUP_ID)};`,
  ...units.map(
    (u) =>
      `UPDATE properties SET group_id = ${q(GROUP_ID)}, knowledge = ${q(u.knowledge)}, booked_only = ${q(u.bookedOnly)}, ` +
      `check_in_time = ${q(u.checkIn)}, check_out_time = ${q(u.checkOut)}, parking = ${q(u.parking)}, ` +
      `wifi_name = ${q(u.wifiName)}, wifi_password = ${q(u.wifiPassword)}, ` +
      `booking_title = CASE WHEN booking_title = '' THEN ${q(u.bookingTitle)} ELSE booking_title END, ` +
      `airbnb_title = CASE WHEN airbnb_title = '' THEN ${q(u.airbnbTitle)} ELSE airbnb_title END, ` +
      `updated_at = ${now} WHERE id = ${q(u.id)};`,
  ),
].join("\n");

const dir = mkdtempSync(join(tmpdir(), "desk-skill-"));
const file = join(dir, "import.sql");
try {
  writeFileSync(file, sql, { mode: 0o600 });
  execFileSync("npx", ["wrangler", "d1", "execute", "cohostai-desk", target, "--file", file, "--yes"], { stdio: ["ignore", "ignore", "inherit"] });
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(`Imported the guest-reply skill into the ${target === "--remote" ? "live" : "local"} desk:`);
console.log(`  Good Living: host name ${hostName}, rules ${rules.length} chars, shared facts ${shared.length} chars`);
for (const u of units) {
  console.log(`  ${u.heading}: facts ${u.knowledge.length} chars, check-in ${u.checkIn}, Wi-Fi ${u.wifiPassword ? "set (booked only)" : "missing"}, arrival ${u.bookedOnly ? "set (booked only)" : "missing"}`);
}
