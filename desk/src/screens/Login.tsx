import { useState, type FormEvent } from "react";
import { api } from "../api";
import { Button, ErrorNote, inputCls } from "../components/ui";

export function Login({ onDone }: { onDone: () => void }) {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/login", { body: { passcode } });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-full max-w-[400px] flex-col justify-center px-6 py-12">
      <img src="/icon-192.png" alt="" className="h-14 w-14 rounded-control" />
      <h1 className="mt-6 text-[28px] font-bold tracking-[-0.02em] leading-tight">CohostAI guest desk</h1>
      <p className="mt-2 text-[15px] text-muted">Every guest chat in one place, with a reply ready in their language.</p>
      <form onSubmit={submit} className="mt-8 space-y-3">
        <label className="block">
          <span className="text-sm font-medium">Passcode or phone code</span>
          <input
            type="password"
            autoComplete="current-password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            className={`${inputCls} mt-1.5`}
            autoFocus
          />
        </label>
        <p className="text-[12.5px] text-muted">New phone? On a computer where the desk is open, go to Settings and tap Show a phone code.</p>
        <ErrorNote text={error} />
        <Button type="submit" disabled={busy || !passcode} className="w-full">
          {busy ? "Opening" : "Open the desk"}
        </Button>
      </form>
    </main>
  );
}
