import { useEffect, useState } from "react";
import { api, type Property } from "../api";
import { Button, ErrorNote, Field, PlatformMark, TestModeStrip, inputCls } from "../components/ui";

interface Scenario {
  id: string;
  label: string;
  platform: "airbnb" | "booking";
}

interface LoadResult {
  status: string;
  reason?: string;
  conversationId?: string;
  added: number;
}

export function TestLab() {
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [propertyId, setPropertyId] = useState("");
  const [note, setNote] = useState<{ text: string; link?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [raw, setRaw] = useState("");

  useEffect(() => {
    Promise.all([api<{ scenarios: Scenario[] }>("/test/scenarios"), api<{ properties: Property[] }>("/properties")])
      .then(([s, p]) => {
        setScenarios(s.scenarios);
        setProperties(p.properties);
        setPropertyId(p.properties[0]?.id ?? "");
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  function describe(results: LoadResult[]) {
    const stored = results.filter((r) => r.status === "stored");
    const link = stored.at(-1)?.conversationId;
    const skipped = results.filter((r) => r.status !== "stored");
    const parts = [`${stored.length} of ${results.length} emails landed in the inbox.`];
    if (skipped.length) parts.push(`Not stored: ${skipped.map((r) => r.reason ?? r.status).join("; ")}.`);
    setNote({ text: parts.join(" "), link });
  }

  async function load(id: string) {
    setBusy(id);
    setError(null);
    setNote(null);
    try {
      const r = await api<{ results: LoadResult[] }>("/test/load", { body: { scenario: id, property_id: propertyId } });
      describe(r.results);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function loadRaw() {
    setBusy("raw");
    setError(null);
    setNote(null);
    try {
      const r = await api<LoadResult>("/test/raw", { body: { raw } });
      describe([r]);
      if (r.status === "stored") setRaw("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function reset() {
    if (!window.confirm("Delete every test guest and test reply?")) return;
    setBusy("reset");
    try {
      await api("/test/reset", { body: {} });
      setNote({ text: "Test guests deleted." });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <TestModeStrip />
      <header className="px-4 pt-5 pb-2">
        <h1 className="text-[28px] font-semibold leading-tight">Test lab</h1>
        <p className="mt-1 text-[15px] text-muted">
          Load made-up guests in the real Airbnb and Booking.com email formats. They land in the inbox like real messages, marked test.
        </p>
      </header>

      <div className="space-y-5 px-4 pt-3">
        <Field label="Which property are the guests writing about?">
          <select value={propertyId} onChange={(e) => setPropertyId(e.target.value)} className={inputCls}>
            {properties.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </Field>

        <ErrorNote text={error} />
        {note && (
          <p role="status" className="rounded-control bg-ok-wash px-3 py-2 text-sm text-ok">
            {note.text}{" "}
            {note.link && <a className="font-medium underline" href={`#/c/${note.link}`}>Open the chat</a>}
          </p>
        )}

        <ul className="divide-y divide-line overflow-hidden rounded-sheet border border-line bg-paper">
          {scenarios.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-4 py-3">
              <PlatformMark platform={s.platform} size="sm" />
              <span className="min-w-0 flex-1 text-sm">{s.label}</span>
              <Button kind="quiet" onClick={() => load(s.id)} disabled={busy !== null} className="shrink-0">
                {busy === s.id ? "Loading" : "Load"}
              </Button>
            </li>
          ))}
        </ul>

        <details className="rounded-sheet border border-line bg-paper px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium">Paste a real email</summary>
          <p className="mt-2 text-sm text-muted">
            In Gmail: open the email, three dots, Show original, copy everything. It is stored as a test, and nothing is replied.
          </p>
          <textarea rows={6} value={raw} onChange={(e) => setRaw(e.target.value)} className={`${inputCls} mt-3 font-mono text-xs`} aria-label="Full email source" />
          <Button onClick={loadRaw} disabled={busy !== null || !raw.trim()} className="mt-3 w-full">
            {busy === "raw" ? "Reading" : "Read this email"}
          </Button>
        </details>

        <Button kind="danger" onClick={reset} disabled={busy !== null} className="w-full">
          Delete all test guests
        </Button>
      </div>
    </>
  );
}
