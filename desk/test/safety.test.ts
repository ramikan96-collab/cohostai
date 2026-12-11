// Test-phase guarantee: the desk cannot send email. If any of these fail, something that can
// reach a guest was added. Do not loosen these checks without Rami's explicit go.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}
const source = [...files(join(root, "worker")), ...files(join(root, "shared"))]
  .filter((f) => /\.(ts|tsx|js)$/.test(f))
  .map((f) => ({ f, s: readFileSync(f, "utf8") }));

describe("test phase: nothing can be sent", () => {
  it("wrangler config has no email-sending binding", () => {
    const cfg = readFileSync(join(root, "wrangler.jsonc"), "utf8").replace(/\/\/.*$/gm, "");
    expect(cfg).not.toMatch(/"send_email"/);
    expect(cfg).not.toMatch(/"services"/);
  });
  it("worker code has no email sender, SMTP or socket", () => {
    for (const { f, s } of source) {
      expect(s, f).not.toMatch(/cloudflare:email|EmailMessage|cloudflare:sockets|\bconnect\(|smtp|nodemailer|resend\.com|sendgrid|mailchannels|gmail\.googleapis/i);
    }
  });
  it("the only outside service the worker uses is Workers AI, through its binding", () => {
    for (const { f, s } of source) {
      const urls = s.match(/https?:\/\/[^\s"'`)]+/g) ?? [];
      const outside = urls.filter((u) => !/airbnb\.com|booking\.com|cohostai\.test/.test(u));
      expect(outside, f).toEqual([]);
      expect(s, f).not.toMatch(/\bfetch\(/);
      expect(s, f).not.toMatch(/@anthropic-ai|from ["']openai["']/);
    }
    const cfg = readFileSync(join(root, "wrangler.jsonc"), "utf8").replace(/\/\/.*$/gm, "");
    expect(cfg).toMatch(/"ai":\s*\{\s*"binding":\s*"AI"/);
  });
  it("send endpoint never marks a message delivered", () => {
    const cfg = source.find(({ f }) => f.endsWith(join("worker", "config.ts")))!.s;
    expect(cfg).toMatch(/export const SENDING_ENABLED = false;/);
    const idx = source.find(({ f }) => f.endsWith(join("worker", "index.ts")))!.s;
    const send = idx.slice(idx.indexOf('app.post("/conversations/:id/send"'), idx.indexOf("// Paste a message by hand"));
    expect(send).toMatch(/'desk', 0,/);
    expect(send).not.toMatch(/delivered = 1|, 1, \?\)/);
  });
});

describe("the Gmail mailbox script only reads", () => {
  const src = readFileSync(join(root, "src", "lib", "mailbox-script.ts"), "utf8");
  it("asks Google for read-only Gmail access and nothing that can send", () => {
    expect(src).toMatch(/auth\/gmail\.readonly/);
    expect(src).not.toMatch(/mail\.google\.com|gmail\.send|gmail\.modify|gmail\.compose|script\.send_mail/);
  });
  it("never calls a Gmail method that sends, changes or deletes mail", () => {
    expect(src).not.toMatch(/sendEmail|\.reply\(|replyAll|\.forward\(|createDraft|moveTo|markRead|markUnread|addLabel|removeLabel|\.star\(|MailApp/);
  });
  it("talks only to the desk's own address", () => {
    const calls = src.match(/UrlFetchApp\.fetch\(([^,]+),/g) ?? [];
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call).toMatch(/UrlFetchApp\.fetch\(DESK \+ '\/api\/inbound',/);
  });
});
