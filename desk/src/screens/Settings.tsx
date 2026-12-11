import { useEffect, useState } from "react";
import { api, type MailboxStatus, type Me } from "../api";
import { Button, ErrorNote, Field, Icon, inputCls } from "../components/ui";
import { MAILBOX_MANIFEST, mailboxScript } from "../lib/mailbox-script";

export function Settings({ me, onSaved }: { me: Me; onSaved: () => void }) {
  const [form, setForm] = useState(me.settings);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof Me["settings"], v: string) => {
    setForm({ ...form, [k]: v });
    setState("idle");
  };

  async function save() {
    setState("saving");
    setError(null);
    try {
      await api("/settings", { method: "PATCH", body: form });
      setState("saved");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setState("idle");
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[640px] pb-10">
      <header className="px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-2 lg:pt-6">
        <h1 className="text-[26px] font-bold tracking-[-0.02em] lg:text-[22px]">Settings</h1>
      </header>
      <div className="space-y-4 px-4 pt-3">
        <Field label="Your name" hint="Replies are written as you, unless a property sets the name guests know.">
          <input value={form.host_name} onChange={(e) => set("host_name", e.target.value)} className={inputCls} />
        </Field>
        <Field label="Your language" hint="Every draft also comes in this language, so you know what it says.">
          <select value={form.host_language} onChange={(e) => set("host_language", e.target.value)} className={inputCls}>
            {Object.entries(me.languages).map(([code, name]) => (
              <option key={code} value={code}>{name}</option>
            ))}
          </select>
        </Field>
        <Field label="Usual tone">
          <select value={form.default_tone} onChange={(e) => set("default_tone", e.target.value)} className={inputCls}>
            {Object.entries(me.tones).map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
        </Field>
        <Field label="Signature" hint="Optional. Added to the end of every reply.">
          <input dir="auto" value={form.signature} onChange={(e) => set("signature", e.target.value)} className={inputCls} />
        </Field>
        <ErrorNote text={error} />
        <Button onClick={save} disabled={state === "saving"} className="w-full">
          {state === "saving" ? "Saving" : state === "saved" ? "Saved" : "Save settings"}
        </Button>

        <PhoneLogin />
        <GuestEmails />

        <a href="#/settings/test" className="mt-6 flex items-center gap-3 rounded-card border border-line px-4 py-3.5 hover:bg-linen/70">
          <span className="flex h-9 w-9 items-center justify-center rounded-control bg-wait-wash text-wait">
            <Icon name="flask" className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">Test lab</span>
            <span className="block text-[12.5px] text-muted">Load made-up guests to try the desk</span>
          </span>
          <Icon name="next" className="h-5 w-5 text-muted rtl:rotate-180" />
        </a>

        <section className="rounded-card border border-line bg-paper px-4 py-4" aria-label="Desk status">
          <h2 className="text-[15px] font-semibold">Status</h2>
          <dl className="mt-2 space-y-1.5 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Replies</dt>
              <dd className="text-end font-medium text-ink-soft">{me.sending_enabled ? "Sent by the desk" : "You send them in Airbnb or Booking.com"}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">AI drafts today</dt>
              <dd className={`font-medium ${me.ai_ready ? "text-ok" : "text-stop"}`}>{me.ai_ready ? `${me.drafts_today} of ${me.draft_limit} free` : "Not connected"}</dd>
            </div>
          </dl>
        </section>

        <Button
          kind="quiet"
          className="w-full"
          onClick={async () => {
            await api("/logout", { body: {} }).catch(() => {});
            window.dispatchEvent(new Event("desk:logged-out"));
          }}
        >
          Log out
        </Button>
        <Button
          kind="danger"
          className="w-full"
          onClick={async () => {
            await api("/logout-everywhere", { body: {} }).catch(() => {});
            window.dispatchEvent(new Event("desk:logged-out"));
          }}
        >
          Log out on every device
        </Button>
      </div>
      </div>
    </div>
  );
}

// ─── Log in on your phone: a one-time code from this (logged-in) desk ──────

function PhoneLogin() {
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function make() {
    setBusy(true);
    setError(null);
    try {
      setCode(await api<{ code: string; expires_at: string }>("/login-code", { body: {} }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-card border border-line bg-paper px-4 py-4" aria-label="Log in on your phone">
      <h2 className="text-[15px] font-semibold">Log in on your phone</h2>
      <p className="mt-1 text-[13px] text-muted">
        Open <span dir="ltr" className="font-medium text-ink">{window.location.host}</span> on your phone and type a phone code instead of the passcode.
      </p>
      {code ? (
        <div className="mt-3 rounded-control bg-linen px-4 py-3 text-center">
          <p dir="ltr" className="text-[30px] font-bold tracking-[0.12em] tabular-nums">{code.code.slice(0, 4)} {code.code.slice(4)}</p>
          <p className="mt-1 text-[12.5px] text-muted">Works once, until {new Date(code.expires_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.</p>
        </div>
      ) : null}
      <ErrorNote text={error} />
      <Button kind="soft" onClick={make} disabled={busy} className="mt-3 w-full">
        {busy ? "Making a code" : code ? "Make a new code" : "Show a phone code"}
      </Button>
      <p className="mt-3 text-[12.5px] text-muted">
        On iPhone, then tap Share and Add to Home Screen, and the desk opens like an app. Log in inside the home screen app, not only in Safari.
      </p>
    </section>
  );
}

// ─── Guest emails: the Gmail script that brings real chats in ───────────────

function GuestEmails() {
  const [status, setStatus] = useState<MailboxStatus | null>(null);
  const [script, setScript] = useState<string | null>(null);
  const [copied, setCopied] = useState<"script" | "manifest" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api<MailboxStatus>("/mailbox").then(setStatus).catch((e) => setError((e as Error).message));
  }, []);

  async function makeScript() {
    setBusy(true);
    setError(null);
    try {
      const { key } = await api<{ key: string }>("/mailbox/key", { body: {} });
      setScript(mailboxScript(window.location.origin, key));
      setStatus((s) => (s ? { ...s, connected: true, last_seen_at: null } : s));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function copy(what: "script" | "manifest", value: string) {
    navigator.clipboard.writeText(value).then(
      () => setCopied(what),
      () => setError("Could not copy. Select the text and copy it by hand."),
    );
  }

  const live = status?.last_seen_at;
  const late = live ? Date.now() - new Date(live).getTime() > 20 * 60_000 : false;
  return (
    <section className="rounded-card border border-line bg-paper px-4 py-4" aria-label="Guest emails">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold">Guest emails</h2>
          <p className={`mt-1 text-[13px] ${late ? "text-wait" : live ? "text-ok" : "text-muted"}`}>
            {!status
              ? "Checking"
              : live
                ? `${late ? "The Gmail script has gone quiet" : "Connected"}. Last check ${ago(live)}. ${status.real_chats} real chat${status.real_chats === 1 ? "" : "s"}.`
                : status.connected
                  ? "Waiting for the Gmail script to check in."
                  : "Not connected. Only Test lab guests so far."}
          </p>
          {status && status.unsigned > 0 && (
            <p className="mt-1 text-[12.5px] text-wait">
              {status.unsigned} email{status.unsigned === 1 ? "" : "s"} left out: Gmail could not confirm Airbnb or Booking.com sent {status.unsigned === 1 ? "it" : "them"}.
            </p>
          )}
        </div>
        <button className="shrink-0 text-[13px] font-semibold text-indigo hover:underline" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? "Hide" : live ? "Reconnect" : "Connect"}
        </button>
      </div>
      {open && (
        <div className="mt-3 space-y-3 text-[13.5px] leading-snug">
          <p className="text-muted">
            A small Google script in the Gmail that gets your Airbnb and Booking.com emails. It only reads them and hands them to the desk every 5 minutes. It cannot send or delete mail. Do this on a computer.
          </p>
          <ol className="list-decimal space-y-1.5 ps-5">
            <li>Tap Make the script below and copy it. A new script stops any older copy.</li>
            <li>Open script.google.com, signed in as that Gmail. New project, name it CohostAI mailbox. Replace everything in Code.gs with the script.</li>
            <li>Gear icon, tick Show appsscript.json. Back in the editor, replace everything in appsscript.json with the second copy.</li>
            <li>Save. Choose setup next to Run, click Run, then Allow (Advanced, then Go to CohostAI mailbox). The log ends with All set.</li>
          </ol>
          {script ? (
            <>
              <textarea readOnly dir="ltr" value={script} rows={4} className={`${inputCls} font-mono text-[11.5px]`} aria-label="Gmail script" onFocus={(e) => e.currentTarget.select()} />
              <div className="flex gap-2">
                <Button onClick={() => copy("script", script)} className="flex-1">{copied === "script" ? "Script copied" : "Copy the script"}</Button>
                <Button kind="quiet" onClick={() => copy("manifest", MAILBOX_MANIFEST)} className="flex-1">{copied === "manifest" ? "Copied" : "Copy appsscript.json"}</Button>
              </div>
            </>
          ) : (
            <Button kind="soft" onClick={makeScript} disabled={busy} className="w-full">{busy ? "Making it" : "Make the script"}</Button>
          )}
        </div>
      )}
      <ErrorNote text={error} />
    </section>
  );
}

function ago(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours} h ago` : new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
}
