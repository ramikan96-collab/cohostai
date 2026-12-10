import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, type Draft, type Me, type Message, type Property, type Status } from "../api";
import { Button, ErrorNote, NeedsReply, PlatformMark, Spinner, STATUS_LABEL, StatusChip, TestModeStrip, formatStay, formatWhen, inputCls } from "../components/ui";

interface Detail {
  conversation: {
    id: string;
    platform: "airbnb" | "booking";
    guest_name: string;
    listing_title: string;
    check_in: string | null;
    check_out: string | null;
    status: Status;
    needs_reply: number;
    property_id: string | null;
    property_name: string | null;
    booking_number: string | null;
    is_test: number;
  };
  messages: Message[];
  draft: (Draft & { created_at: string }) | null;
}

export function Conversation({ id, me }: { id: string; me: Me }) {
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<Detail>(`/conversations/${id}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    load();
    api(`/conversations/${id}/read`, { body: {} }).catch(() => {});
  }, [id, load]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [data?.messages.length]);

  if (error && !data)
    return (
      <div className="mx-auto max-w-[560px] p-4">
        <a href="#/" className="text-sm font-medium text-indigo">Back to inbox</a>
        <div className="mt-4"><ErrorNote text={error} /></div>
      </div>
    );
  if (!data) return <Spinner label="Opening the chat" />;
  const c = data.conversation;

  return (
    <div className="mx-auto flex min-h-full max-w-[560px] flex-col">
      <TestModeStrip />
      <header className="sticky top-0 z-10 border-b border-line bg-linen/95 px-3 py-2.5 backdrop-blur">
        <div className="flex items-center gap-3">
          <a href="#/" aria-label="Back to inbox" className="-ml-1 flex h-10 w-10 items-center justify-center rounded-full text-indigo active:bg-paper">
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </a>
          <PlatformMark platform={c.platform} size="sm" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[17px] font-semibold leading-tight">{c.guest_name}</h1>
            <p className="truncate text-xs text-muted">
              {c.property_name ?? (c.listing_title || "No property yet")}
              {c.check_in ? `, ${formatStay(c.check_in, c.check_out)}` : ""}
            </p>
          </div>
          <StatusMenu
            status={c.status}
            needsReply={Boolean(c.needs_reply)}
            onChange={async (body) => { await api(`/conversations/${c.id}`, { method: "PATCH", body }); load(); }}
          />
        </div>
        {!c.property_id && <PropertyPicker conversationId={c.id} onPicked={load} />}
      </header>

      <main className="flex-1 space-y-2.5 px-3 py-4" aria-live="polite">
        {data.messages.map((m) => (
          <Bubble key={m.id} m={m} guest={c.guest_name} />
        ))}
        <div ref={bottom} />
      </main>

      <Composer conversationId={c.id} me={me} initialDraft={data.draft} onChanged={load} />
    </div>
  );
}

function Bubble({ m, guest }: { m: Message; guest: string }) {
  const [showMine, setShowMine] = useState(false);
  if (m.role === "system")
    return (
      <p className="mx-auto w-fit max-w-[85%] rounded-full bg-paper px-3 py-1 text-center text-xs text-muted shadow-lift">
        {m.body} <span className="opacity-70">{formatWhen(m.sent_at)}</span>
      </p>
    );
  const mine = m.role === "host";
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] rounded-bubble px-3.5 py-2.5 ${mine ? "rounded-br-md bg-indigo-wash" : "rounded-bl-md bg-paper shadow-lift"}`}>
        <p dir="auto" className="whitespace-pre-wrap break-words text-[15px] leading-snug">
          {showMine && m.body_host_language ? m.body_host_language : m.body}
        </p>
        <div className="mt-1 flex items-center gap-2 text-[11px] text-muted">
          <span>{mine ? "You" : guest}</span>
          <span>{formatWhen(m.sent_at)}</span>
          {mine && m.source === "desk" && !m.delivered && <span className="text-wait">Test, not sent</span>}
          {m.source === "manual" && <span>Pasted</span>}
          {mine && m.body_host_language && (
            <button className="ml-auto font-medium text-indigo" onClick={() => setShowMine((v) => !v)}>
              {showMine ? "Original" : "My language"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const STATUS_CHOICES: Status[] = ["inquiry", "booked", "canceled", "review", "done"];

function StatusMenu({ status, needsReply, onChange }: { status: Status; needsReply: boolean; onChange: (b: { status?: Status; needs_reply?: boolean }) => void }) {
  const [open, setOpen] = useState(false);
  const pick = (b: { status?: Status; needs_reply?: boolean }) => {
    setOpen(false);
    onChange(b);
  };
  return (
    <div className="relative">
      <button onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} aria-label="Change status" className="flex min-h-10 items-center gap-1">
        {needsReply ? <NeedsReply /> : <StatusChip status={status} />}
      </button>
      {open && (
        <ul role="menu" className="absolute right-0 top-11 z-30 w-52 overflow-hidden rounded-control border border-line bg-paper shadow-lift">
          <li>
            <button role="menuitem" className="block w-full border-b border-line px-4 py-3 text-left text-sm font-medium text-indigo active:bg-linen" onClick={() => pick({ needs_reply: !needsReply })}>
              {needsReply ? "Mark as answered" : "Mark as needs reply"}
            </button>
          </li>
          {STATUS_CHOICES.map((s) => (
            <li key={s}>
              <button
                role="menuitem"
                className={`block w-full px-4 py-2.5 text-left text-sm active:bg-linen ${s === status ? "font-semibold text-indigo" : ""}`}
                onClick={() => pick({ status: s })}
              >
                {STATUS_LABEL[s]}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PropertyPicker({ conversationId, onPicked }: { conversationId: string; onPicked: () => void }) {
  const [props, setProps] = useState<Property[]>([]);
  useEffect(() => {
    api<{ properties: Property[] }>("/properties").then((r) => setProps(r.properties)).catch(() => {});
  }, []);
  if (!props.length) return null;
  return (
    <div className="mt-2 flex items-center gap-2 rounded-control bg-wait-wash px-3 py-2 text-sm text-wait">
      <span className="shrink-0">Which property?</span>
      <select
        className="min-w-0 flex-1 rounded-control border border-line bg-paper px-2 py-1.5 text-sm text-ink"
        defaultValue=""
        onChange={async (e) => {
          if (!e.target.value) return;
          await api(`/conversations/${conversationId}`, { method: "PATCH", body: { property_id: e.target.value } });
          onPicked();
        }}
      >
        <option value="">Choose</option>
        {props.map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
    </div>
  );
}

function Composer({ conversationId, me, initialDraft, onChanged }: { conversationId: string; me: Me; initialDraft: Draft | null; onChanged: () => void }) {
  const [tone, setTone] = useState(initialDraft?.tone ?? me.settings.default_tone ?? "warm");
  const [instructions, setInstructions] = useState("");
  const [draft, setDraft] = useState<Draft | null>(initialDraft);
  const [reply, setReply] = useState(initialDraft?.reply ?? "");
  const [busy, setBusy] = useState<"draft" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pasting, setPasting] = useState(false);
  const hostLang = me.languages[me.settings.host_language] ?? "English";

  async function writeDraft() {
    setBusy("draft");
    setError(null);
    try {
      const r = await api<{ draft: Draft }>(`/conversations/${conversationId}/draft`, { body: { tone, instructions } });
      setDraft(r.draft);
      setReply(r.draft.reply);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    setBusy("send");
    setError(null);
    try {
      const edited = draft && reply.trim() !== draft.reply.trim();
      await api(`/conversations/${conversationId}/send`, {
        body: { body: reply, body_host_language: draft && !edited ? draft.reply_host_language : "" },
      });
      setConfirming(false);
      setDraft(null);
      setReply("");
      setInstructions("");
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="sticky bottom-0 z-10 border-t border-line bg-linen/95 px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur">
      {draft ? (
        <div className="slip-in overflow-hidden rounded-sheet bg-paper shadow-lift">
          <div className="px-4 pt-3 pb-4">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Reply in {draft.guest_language || "the guest's language"}</span>
              <span>{me.tones[draft.tone] ?? draft.tone}</span>
            </div>
            <textarea
              dir="auto"
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              rows={Math.min(9, Math.max(3, Math.ceil(reply.length / 38)))}
              className="mt-2 w-full resize-none bg-transparent text-[15px] leading-snug focus:outline-none"
              aria-label="Reply to send"
            />
          </div>
          <div className="slip-perforation" aria-hidden />
          <div className="bg-paper px-4 pt-3 pb-4">
            <p className="text-xs text-muted">In {hostLang}, so you know what it says</p>
            <p dir="auto" className="mt-1.5 whitespace-pre-wrap text-sm leading-snug text-muted">
              {reply.trim() === draft.reply.trim() ? draft.reply_host_language : "You edited the reply. Write it again to refresh this copy."}
            </p>
            {draft.notes && draft.notes.length > 0 && (
              <ul className="mt-3 space-y-1 rounded-control bg-wait-wash px-3 py-2 text-[13px] leading-snug text-ink" aria-label="Check before sending">
                {draft.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : (
        <textarea
          dir="auto"
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          rows={2}
          placeholder="What should the reply say? Any language. Leave empty and the AI answers what's open."
          className={`${inputCls} resize-none`}
          aria-label="What the reply should say"
        />
      )}

      <div className="no-scrollbar -mx-3 mt-3 flex gap-2 overflow-x-auto px-3" role="radiogroup" aria-label="Tone">
        {Object.entries(me.tones).map(([key, label]) => (
          <button
            key={key}
            role="radio"
            aria-checked={tone === key}
            onClick={() => setTone(key)}
            className={`min-h-9 shrink-0 rounded-full border px-3.5 text-sm transition-colors ${tone === key ? "border-indigo bg-indigo-wash font-medium text-indigo-deep" : "border-line bg-paper text-muted"}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mt-3"><ErrorNote text={error} /></div>

      <div className="mt-3 flex gap-2">
        {draft ? (
          <>
            <Button kind="quiet" onClick={writeDraft} disabled={busy !== null} className="flex-1">
              {busy === "draft" ? "Writing" : "Write again"}
            </Button>
            <Button onClick={() => setConfirming(true)} disabled={busy !== null || !reply.trim()} className="flex-[1.4]">
              Send
            </Button>
          </>
        ) : (
          <>
            <Button kind="quiet" onClick={() => setPasting(true)} disabled={busy !== null} className="shrink-0">
              Paste
            </Button>
            <Button onClick={writeDraft} disabled={busy !== null || !me.ai_ready} className="flex-1">
              {busy === "draft" ? "Writing" : me.ai_ready ? "Write a reply" : "AI not connected yet"}
            </Button>
          </>
        )}
      </div>
      {draft && (
        <button className="mt-2 w-full py-1 text-center text-sm text-muted" onClick={() => { setDraft(null); setReply(""); }}>
          Discard this draft
        </button>
      )}

      {confirming && (
        <Sheet onClose={() => setConfirming(false)} title="Save this reply as a test?">
          <p className="text-[15px] text-muted">
            The desk is in test mode. Your reply is saved into the chat history only. It does not go to the guest, Airbnb or Booking.com.
          </p>
          <div className="mt-5 flex gap-2">
            <Button kind="quiet" onClick={() => setConfirming(false)} className="flex-1">Keep editing</Button>
            <Button onClick={send} disabled={busy !== null} className="flex-1">{busy === "send" ? "Saving" : "Save as test"}</Button>
          </div>
        </Sheet>
      )}
      {pasting && <PasteSheet conversationId={conversationId} onClose={() => setPasting(false)} onDone={() => { setPasting(false); onChanged(); }} />}
    </section>
  );
}

function PasteSheet({ conversationId, onClose, onDone }: { conversationId: string; onClose: () => void; onDone: () => void }) {
  const [role, setRole] = useState<"guest" | "host">("guest");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function save() {
    try {
      await api(`/conversations/${conversationId}/messages`, { body: { role, body } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Sheet onClose={onClose} title="Paste a message">
      <p className="text-sm text-muted">For messages that never reached email, so the AI still sees the whole chat.</p>
      <div className="mt-3 flex gap-2" role="radiogroup" aria-label="Who wrote it">
        {(["guest", "host"] as const).map((r) => (
          <button key={r} role="radio" aria-checked={role === r} onClick={() => setRole(r)}
            className={`min-h-9 flex-1 rounded-control border text-sm ${role === r ? "border-indigo bg-indigo-wash font-medium text-indigo-deep" : "border-line bg-paper text-muted"}`}>
            {r === "guest" ? "From the guest" : "From me"}
          </button>
        ))}
      </div>
      <textarea dir="auto" rows={5} value={body} onChange={(e) => setBody(e.target.value)} className={`${inputCls} mt-3 resize-none`} aria-label="Message text" />
      <div className="mt-3"><ErrorNote text={error} /></div>
      <div className="mt-3 flex gap-2">
        <Button kind="quiet" onClick={onClose} className="flex-1">Cancel</Button>
        <Button onClick={save} disabled={!body.trim()} className="flex-1">Add to chat</Button>
      </div>
    </Sheet>
  );
}

function Sheet({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-ink/40" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="slip-in w-full max-w-[560px] rounded-t-sheet bg-paper px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold">{title}</h2>
        <div className="mt-2">{children}</div>
      </div>
    </div>
  );
}
