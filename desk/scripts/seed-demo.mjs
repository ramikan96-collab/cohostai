#!/usr/bin/env node
// Copies the made-up test chats (is_test = 1) from the LOCAL desk database to the LIVE one,
// so the live desk has a few chats to look at. Only rows marked test are read or written:
// the fixtures in shared/fixtures.ts, never real guest data. Rows already on live are left alone.
//
//   node scripts/seed-demo.mjs            dry run: counts only
//   node scripts/seed-demo.mjs --apply    writes to the live database
//
// Load the chats locally first (Test lab, or `node scripts/smoke.mjs` without its final reset).
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DB = "cohostai-desk";
const apply = process.argv.includes("--apply");

function local(sql) {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", DB, "--local", "--json", "--command", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return JSON.parse(out)[0].results;
}

const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);

const conversations = local("SELECT * FROM conversations WHERE is_test = 1");
if (conversations.some((c) => c.is_test !== 1)) throw new Error("A row without is_test = 1 slipped in. Stopping.");
const ids = conversations.map((c) => q(c.id)).join(", ");
if (!conversations.length) {
  console.log("No test chats in the local database. Load some in the Test lab first.");
  process.exit(1);
}
const messages = local(`SELECT * FROM messages WHERE conversation_id IN (${ids})`);
const drafts = local(`SELECT * FROM drafts WHERE conversation_id IN (${ids})`);

// Plain INSERT OR IGNORE; child rows only when their chat made it in (a chat with the same
// thread on live is skipped, and its messages with it).
const lines = [];
for (const c of conversations) {
  const cols = Object.keys(c);
  lines.push(`INSERT OR IGNORE INTO conversations (${cols.join(", ")}) VALUES (${cols.map((k) => q(c[k])).join(", ")});`);
}
for (const [table, rows] of [["messages", messages], ["drafts", drafts]]) {
  for (const r of rows) {
    const cols = Object.keys(r);
    lines.push(
      `INSERT OR IGNORE INTO ${table} (${cols.join(", ")}) SELECT ${cols.map((k) => q(r[k])).join(", ")} ` +
        `WHERE EXISTS (SELECT 1 FROM conversations WHERE id = ${q(r.conversation_id)} AND is_test = 1);`,
    );
  }
}
// Every statement must be an insert of test rows: refuse anything else before it reaches live.
if (lines.some((l) => !/^INSERT OR IGNORE INTO (conversations|messages|drafts) /.test(l))) throw new Error("Unexpected statement. Stopping.");

console.log(`Test chats: ${conversations.length}, messages: ${messages.length}, drafts: ${drafts.length}`);
if (!apply) {
  console.log("Dry run. Add --apply to copy them to the live desk.");
  process.exit(0);
}

const dir = mkdtempSync(join(tmpdir(), "desk-seed-"));
const file = join(dir, "seed.sql");
try {
  writeFileSync(file, lines.join("\n") + "\n", { mode: 0o600 });
  execFileSync("npx", ["wrangler", "d1", "execute", DB, "--remote", "--file", file, "--yes"], { stdio: ["ignore", "inherit", "inherit"] });
  console.log("Copied to the live desk.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
