import { useState } from "react";
import { api, type Me } from "../api";
import { Button, ErrorNote, Field, inputCls } from "../components/ui";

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
    <>
      <header className="px-4 pt-5 pb-2">
        <h1 className="text-[28px] font-semibold leading-tight">Settings</h1>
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

        <section className="mt-6 rounded-sheet border border-line bg-paper px-4 py-4" aria-label="Desk status">
          <h2 className="text-[15px] font-semibold">Status</h2>
          <dl className="mt-2 space-y-1.5 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Sending to guests</dt>
              <dd className="font-medium text-wait">{me.sending_enabled ? "On" : "Off (test mode)"}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">AI drafts today</dt>
              <dd className={`font-medium ${me.ai_ready ? "text-ok" : "text-stop"}`}>{me.ai_ready ? `${me.drafts_today} of ${me.draft_limit} free` : "Not connected"}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Guest emails</dt>
              <dd className="font-medium text-muted">Test lab only</dd>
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
      </div>
    </>
  );
}
