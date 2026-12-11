import { useCallback, useEffect, useRef, useState } from "react";
import { api, type CalendarStay, type Draft, type MediaItem, type Me, type Message, type Platform, type Status } from "../api";
import {
  Avatar, Button, DemoMark, ErrorNote, Icon, NeedsReply, Sheet, Spinner, STATUS_LABEL, StatusChip, Tags, TestModeStrip,
  buttonClass, formatDay, formatStay, formatWhen, inputCls, nightsBetween,
} from "../components/ui";
import { unitBg, useStore } from "../lib/store";

interface Detail {
  conversation: {
    id: string;
    platform: Platform;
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
    tags: string[];
    calendar_unit_id: string | null;
    open_url: string | null;
  };
  messages: Message[];
  draft: (Draft & { created_at: string }) | null;
  stay: CalendarStay | null;
  calendar_connected: boolean;
}

const platformName = (p: Platform) => (p === "airbnb" ? "Airbnb" : "Booking.com");

export function Conversation({ id, me }: { id: string; me: Me }) {
  const { refresh } = useStore();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stayOpen, setStayOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const d = await api<Detail>(`/conversations/${id}`);
      setData(d);
      setError(null);
      return d;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }, [id]);

  useEffect(() => {
    load().then((d) => d && setDraft(d.draft));
    api(`/conversations/${id}/read`, { body: {} })
      .then(refresh)
      .catch(() => {});
  }, [id, load, refresh]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [data?.messages.length]);

  const changed = useCallback(async () => {
    await load();
    refresh();
  }, [load, refresh]);

  if (error && !data)
    return (
      <div className="p-4">
        <a href="#/" className="text-sm font-semibold text-indigo">Back to inbox</a>
        <div className="mt-4"><ErrorNote text={error} /></div>
      </div>
    );
  if (!data) return <Spinner label="Opening the chat" />;
  const c = data.conversation;
  const nights = nightsBetween(c.check_in, c.check_out);

  const panel = <StayPanel data={data} draft={draft} />;

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="shrink-0 border-b border-line bg-paper px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 lg:px-5 lg:py-3">
          <div className="flex items-center gap-2.5">
            <a href="#/" aria-label="Back to inbox" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-indigo hover:bg-linen lg:hidden">
              <Icon name="back" className="h-6 w-6 rtl:rotate-180" strokeWidth={2} />
            </a>
            <StoreAvatar name={c.guest_name} propertyId={c.property_id} platform={c.platform} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-[16px] font-semibold leading-tight">{c.guest_name}</h1>
                {c.is_test ? <DemoMark /> : null}
                <span className="hidden sm:inline"><StatusChip status={c.status} /></span>
              </div>
              <p className="truncate text-[12.5px] text-muted">
                {c.property_name ?? (c.listing_title || "Unit not known yet")}
                <span className="hidden sm:inline"> on {platformName(c.platform)}</span>
                {c.check_in ? `, ${formatStay(c.check_in, c.check_out)}` : ""}
                {nights ? `, ${nights} night${nights === 1 ? "" : "s"}` : ""}
              </p>
            </div>
            <button
              onClick={() => setStayOpen(true)}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-control px-2.5 text-[13px] font-semibold text-indigo hover:bg-indigo-wash xl:hidden"
              aria-label="Show the stay"
            >
              <Icon name="panel" className="h-[18px] w-[18px]" />
              <span className="hidden sm:inline">Stay</span>
            </button>
            <StatusMenu
              status={c.status}
              needsReply={Boolean(c.needs_reply)}
              onChange={async (body) => {
                await api(`/conversations/${c.id}`, { method: "PATCH", body });
                changed();
              }}
            />
          </div>
          {!c.property_id && <PropertyPicker conversationId={c.id} onPicked={changed} />}
        </header>
        {c.is_test ? <TestModeStrip className="shrink-0 lg:hidden" /> : null}

        <div className="min-h-0 flex-1 overflow-y-auto bg-canvas" aria-live="polite">
          <div className="mx-auto flex max-w-[760px] flex-col gap-2 px-3 py-4 lg:px-6">
            {data.messages.length === 0 && <p className="py-8 text-center text-sm text-muted">No messages yet.</p>}
            {data.messages.map((m) => (
              <Bubble key={m.id} m={m} guest={c.guest_name} test={Boolean(c.is_test)} platform={c.platform} />
            ))}
            <div ref={bottom} />
          </div>
        </div>

        <Composer
          conversation={c}
          me={me}
          draft={draft}
          setDraft={setDraft}
          onChanged={changed}
        />
      </div>

      <aside className="hidden w-[288px] shrink-0 overflow-y-auto border-s border-line bg-paper xl:block" aria-label="The stay">
        {panel}
      </aside>
      {stayOpen && (
        <Sheet title="The stay" onClose={() => setStayOpen(false)}>
          {panel}
        </Sheet>
      )}
    </div>
  );
}

function StoreAvatar({ name, propertyId, platform }: { name: string; propertyId: string | null; platform: Platform }) {
  const { units } = useStore();
  return <Avatar name={name} colorClass={unitBg(units, propertyId)} platform={platform} size="sm" />;
}

function Bubble({ m, guest, test, platform }: { m: Message; guest: string; test: boolean; platform: Platform }) {
  const [showMine, setShowMine] = useState(false);
  if (m.role === "system")
    return (
      <p className="mx-auto my-1 w-fit max-w-[85%] rounded-full border border-line bg-paper px-3 py-1 text-center text-[12px] text-muted">
        {m.body} <span className="opacity-70">{formatWhen(m.sent_at)}</span>
      </p>
    );
  const mine = m.role === "host";
  return (
    <div className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
      <span className="mb-1 px-1 text-[11.5px] text-muted">
        {mine ? "You" : guest}, {formatWhen(m.sent_at)}
        {mine && m.source === "desk" && !m.delivered ? (
          test ? <span className="text-wait">, test, not sent</span> : <span>, copied to {platformName(platform)}</span>
        ) : null}
        {m.source === "manual" ? ", pasted" : ""}
      </span>
      <div className={`max-w-[85%] px-3.5 py-2.5 lg:max-w-[78%] ${mine ? "rounded-bubble rounded-ee-[4px] bg-indigo-wash" : "rounded-bubble rounded-es-[4px] border border-line bg-paper"}`}>
        <p dir="auto" className="text-start text-[14.5px] leading-[1.45] break-words whitespace-pre-wrap">
          {showMine && m.body_host_language ? m.body_host_language : m.body}
        </p>
        {mine && m.body_host_language && (
          <button className="mt-1 text-[12px] font-semibold text-indigo" onClick={() => setShowMine((v) => !v)}>
            {showMine ? "Show what the guest got" : "Show in my language"}
          </button>
        )}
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
    <div className="relative shrink-0">
      <button onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} aria-label="Change status" className="flex min-h-10 items-center gap-1 px-1">
        {needsReply ? <NeedsReply /> : <StatusChip status={status} short />}
      </button>
      {open && (
        <>
          <button className="fixed inset-0 z-30 cursor-default" aria-label="Close menu" onClick={() => setOpen(false)} />
          <ul role="menu" className="absolute end-0 top-11 z-40 w-56 overflow-hidden rounded-control border border-line bg-paper shadow-lift">
            <li>
              <button role="menuitem" className="block w-full border-b border-line px-4 py-3 text-start text-sm font-semibold text-indigo hover:bg-linen" onClick={() => pick({ needs_reply: !needsReply })}>
                {needsReply ? "Mark as answered" : "Mark as needs reply"}
              </button>
            </li>
            {STATUS_CHOICES.map((s) => (
              <li key={s}>
                <button role="menuitem" className={`block w-full px-4 py-2.5 text-start text-sm hover:bg-linen ${s === status ? "font-semibold text-indigo" : ""}`} onClick={() => pick({ status: s })}>
                  {STATUS_LABEL[s]}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function PropertyPicker({ conversationId, onPicked }: { conversationId: string; onPicked: () => void }) {
  const { units } = useStore();
  if (!units.length) return null;
  return (
    <div className="mt-2 flex items-center gap-2 rounded-control bg-wait-wash px-3 py-2 text-sm text-wait">
      <span className="shrink-0">Which unit is this?</span>
      <select
        className="min-w-0 flex-1 rounded-control border border-line-strong bg-paper px-2 py-1.5 text-sm text-ink"
        defaultValue=""
        onChange={async (e) => {
          if (!e.target.value) return;
          await api(`/conversations/${conversationId}`, { method: "PATCH", body: { property_id: e.target.value } });
          onPicked();
        }}
      >
        <option value="">Choose</option>
        {units.map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
    </div>
  );
}

// ─── The stay panel (right side on a wide screen, a sheet on the phone) ─────

function StayPanel({ data, draft }: { data: Detail; draft: Draft | null }) {
  const { units } = useStore();
  const c = data.conversation;
  const s = data.stay;
  const nights = s?.nights || nightsBetween(c.check_in, c.check_out);
  const guestTag = c.tags.find((t) => /^\d+ guests$/.test(t));
  const extras = s
    ? [
        s.pet && "Pet",
        s.parking && "Parking",
        s.earlyCheckIn && `Early check-in ${s.earlyCheckIn}`,
        s.lateCheckOut && `Late checkout ${s.lateCheckOut}`,
        s.returning && "Stayed before",
      ].filter((x): x is string => Boolean(x))
    : [];
  const rows: [string, string][] = [
    ["Unit", c.property_name ?? "Not known yet"],
    ["Platform", platformName(c.platform)],
    ["Dates", s ? `${formatDay(s.checkIn, true)} to ${formatDay(s.checkOut, true)}` : c.check_in ? formatStay(c.check_in, c.check_out) : "Not given yet"],
  ];
  if (nights) rows.push(["Nights", String(nights)]);
  if (s?.guests) rows.push(["Guests", String(s.guests)]);
  else if (guestTag) rows.push(["Guests", `${guestTag.split(" ")[0]} (from the chat)`]);
  rows.push(["Status", STATUS_LABEL[c.status]]);
  if (s?.ref ?? c.booking_number) rows.push(["Reservation", (s?.ref ?? c.booking_number)!]);

  const calendarNote = c.is_test
    ? "Demo chat: not looked up in the KASA calendar."
    : !c.calendar_unit_id
      ? "No calendar connected yet for this unit."
      : !data.calendar_connected
        ? "The KASA calendar could not be read right now."
        : s
          ? "Found in the KASA calendar."
          : "Not in the KASA calendar (yet).";

  const better = draft?.better_unit;
  const inReply = better && draft?.reply.toLowerCase().includes(better.toLowerCase());

  return (
    <div className="flex flex-col gap-5 py-1 xl:p-4">
      <section>
        <h2 className="text-[12px] font-medium text-muted">The stay</h2>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13.5px]">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted">{k}</dt>
              <dd className="flex min-w-0 items-center gap-1.5 font-medium">
                {k === "Unit" && c.property_id && <i className={`block h-2 w-2 shrink-0 rounded-[3px] ${unitBg(units, c.property_id)}`} aria-hidden />}
                <span className="truncate">{v}</span>
              </dd>
            </div>
          ))}
        </dl>
        {extras.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-[5px]">
            {extras.map((x) => (
              <span key={x} className="rounded-tag bg-tag-other-wash px-[7px] py-[2px] text-[11.5px] font-medium text-tag-other">{x}</span>
            ))}
          </div>
        )}
        <p className="mt-2.5 text-[12px] text-muted">{calendarNote}</p>
      </section>

      {c.tags.length > 0 && (
        <section>
          <h2 className="text-[12px] font-medium text-muted">What the guest wants</h2>
          <Tags tags={c.tags} className="mt-2" />
        </section>
      )}

      {better && (
        <section className="rounded-card border border-ok-line bg-ok-wash/60 p-3 text-[13px] leading-[1.45]">
          <p className="mb-1 font-semibold text-ok">Better fit: {better}</p>
          {draft?.better_reason && <p dir="auto">{draft.better_reason}</p>}
          {inReply && <p className="mt-2 font-semibold text-ok">Already in the reply</p>}
        </section>
      )}

      <section>
        <h2 className="text-[12px] font-medium text-muted">House rules the AI followed</h2>
        {draft?.checks?.length ? (
          <ul className="mt-2 space-y-1.5 text-[13px]">
            {draft.checks.map((ch) => (
              <li key={ch.label} className={`flex items-start gap-2 ${ch.ok ? "text-ink-soft" : "font-medium text-wait"}`}>
                <Icon name={ch.ok ? "check" : "alert"} className={`mt-px h-4 w-4 shrink-0 ${ch.ok ? "text-ok" : "text-wait"}`} strokeWidth={2.2} />
                {ch.label}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-[13px] text-muted">{draft?.manual ? "You are writing this one yourself." : "Write a reply and the checks show here."}</p>
        )}
      </section>
    </div>
  );
}

// ─── The composer: the AI's reply, docked under the chat ────────────────────

function Composer({
  conversation: c,
  me,
  draft,
  setDraft,
  onChanged,
}: {
  conversation: Detail["conversation"];
  me: Me;
  draft: Draft | null;
  setDraft: (d: Draft | null) => void;
  onChanged: () => void;
}) {
  const [tone, setTone] = useState(draft?.tone ?? me.settings.default_tone ?? "warm");
  const [instructions, setInstructions] = useState("");
  const [askOpen, setAskOpen] = useState(false);
  const [reply, setReply] = useState(draft?.reply ?? "");
  const [busy, setBusy] = useState<"draft" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [mine, setMine] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const hostLang = me.languages[me.settings.host_language] ?? "English";

  useEffect(() => {
    setReply(draft?.reply ?? "");
  }, [draft?.id, draft?.reply]);

  async function writeDraft() {
    setBusy("draft");
    setError(null);
    try {
      const r = await api<{ draft: Draft }>(`/conversations/${c.id}/draft`, { body: { tone, instructions } });
      setDraft(r.draft);
      setReply(r.draft.reply);
      setAskOpen(false);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function writeMyself(start = "") {
    setDraft({ id: "manual", tone, guest_language: "", reply: start, reply_host_language: "", manual: true });
    setReply(start);
    setTimeout(() => area.current?.focus(), 0);
  }

  function insertLink(url: string) {
    const next = reply.trim() ? `${reply.trimEnd()}\n${url}` : url;
    if (!draft) writeMyself(next);
    else setReply(next);
    setAttaching(false);
  }

  // Real chats: the desk never sends. It copies the reply, opens the chat on the platform, and keeps
  // the reply in the history. The clipboard and the link must run inside the tap itself (iPhone).
  function copyForPlatform() {
    if (busy) return; // one tap, one saved reply
    const text = reply;
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).catch(() => setError("Could not copy. Select the reply and copy it by hand."));
    void send();
  }

  async function send() {
    setBusy("send");
    setError(null);
    try {
      const edited = !draft || draft.manual || reply.trim() !== draft.reply.trim();
      await api(`/conversations/${c.id}/send`, { body: { body: reply, body_host_language: edited ? "" : (draft?.reply_host_language ?? "") }, keepalive: true });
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

  const failed = draft?.checks?.filter((x) => !x.ok).length ?? 0;
  const sameLanguage = Boolean(draft?.guest_language && draft.guest_language.toLowerCase() === hostLang.toLowerCase());
  const notes = draft?.notes ?? [];
  const edited = Boolean(draft && !draft.manual && reply.trim() !== draft.reply.trim());

  const toneSelect = (
    <select
      value={tone}
      onChange={(e) => setTone(e.target.value)}
      aria-label="Tone"
      className="ms-auto rounded-[7px] border border-line-strong bg-paper px-2 py-1 text-[12.5px] text-ink-soft focus:border-indigo focus:outline-none"
    >
      {Object.entries(me.tones).map(([key, label]) => (
        <option key={key} value={key}>{label}</option>
      ))}
    </select>
  );

  return (
    <section className="shrink-0 border-t border-line bg-paper px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:border-t-0 lg:px-5 lg:pb-5" aria-label="Reply">
      <div className="mx-auto max-w-[760px] rounded-card border-[1.5px] border-indigo-line bg-paper shadow-composer">
        <div className="flex items-center gap-2.5 border-b border-line px-3 py-2 text-[12.5px] whitespace-nowrap">
          <span className="flex items-center gap-1 font-semibold text-indigo">
            <Icon name="spark" className="h-4 w-4" />
            {draft?.manual ? "Your reply" : "AI reply"}
          </span>
          {draft && !draft.manual && draft.guest_language && <span className="hidden text-muted sm:inline">in {draft.guest_language}</span>}
          {draft && !draft.manual && draft.reply_host_language && !sameLanguage && (
            <button className="font-medium text-indigo hover:underline" onClick={() => setMine((v) => !v)} aria-pressed={mine}>
              {mine ? "Show the reply" : `See it in ${hostLang}`}
            </button>
          )}
          {toneSelect}
        </div>

        {draft ? (
          <>
            {mine && draft.reply_host_language && !sameLanguage ? (
              <p dir="auto" className="max-h-[34dvh] overflow-y-auto px-3 py-2.5 text-start text-[14px] leading-[1.5] whitespace-pre-wrap text-ink-soft">
                {edited ? "You edited the reply. Write it again to refresh this copy." : draft.reply_host_language}
              </p>
            ) : (
              <textarea
                ref={area}
                dir="auto"
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                rows={Math.min(8, Math.max(3, Math.ceil(reply.length / 60) + (reply.match(/\n/g)?.length ?? 0)))}
                placeholder="Write your reply"
                className="block max-h-[34dvh] w-full resize-none bg-transparent px-3 py-2.5 text-start text-[14.5px] leading-[1.5] focus:outline-none"
                aria-label="Reply to send"
              />
            )}
            {notes.length > 0 && (
              <ul className="mx-3 mb-2 space-y-1 rounded-control bg-wait-wash px-3 py-2 text-[12.5px] leading-snug text-ink" aria-label="Check before sending">
                {notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <textarea
            dir="auto"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            rows={2}
            placeholder="What should the reply say? Any language. Leave it empty and the AI answers what is open."
            className="block w-full resize-none bg-transparent px-3 py-2.5 text-start text-[14px] leading-[1.45] placeholder:text-faint focus:outline-none"
            aria-label="What the reply should say"
          />
        )}

        {draft && askOpen && (
          <div className="border-t border-line px-3 py-2">
            <input
              dir="auto"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && writeDraft()}
              placeholder="What should change? For example: shorter, offer Big Kasa"
              className={`${inputCls} py-2 text-[14px]`}
              aria-label="What should change"
            />
          </div>
        )}

        {error && <div className="px-3 pb-2"><ErrorNote text={error} /></div>}

        <div className="flex items-center gap-1.5 border-t border-line px-2.5 py-2">
          {draft && !draft.manual ? (
            <span className={`me-auto hidden items-center gap-1 text-[12px] sm:flex ${failed ? "text-wait" : "text-ok"}`}>
              <Icon name={failed ? "alert" : "check"} className="h-4 w-4" strokeWidth={2.2} />
              {failed ? `${failed} house rule${failed === 1 ? "" : "s"} to check` : "House rules checked"}
            </span>
          ) : (
            <span className="me-auto" />
          )}
          <button
            onClick={() => setAttaching(true)}
            className="flex h-10 w-10 items-center justify-center rounded-control text-ink-soft hover:bg-linen"
            aria-label="Attach a photo or video"
            title="Attach a photo or video"
          >
            <Icon name="clip" />
          </button>
          {draft ? (
            <>
              {!draft.manual && (
                <button onClick={() => setAskOpen((v) => !v)} className={`hidden h-10 rounded-control px-2.5 text-[13px] font-semibold hover:bg-linen sm:block ${askOpen ? "text-indigo" : "text-ink-soft"}`} aria-pressed={askOpen}>
                  Change
                </button>
              )}
              <Button kind="soft" onClick={writeDraft} disabled={busy !== null || !me.ai_ready}>
                {busy === "draft" ? "Writing" : draft.manual ? "Let the AI write" : "Rewrite"}
              </Button>
              <Button onClick={() => setConfirming(true)} disabled={busy !== null || !reply.trim()} className="px-5">
                Send
              </Button>
            </>
          ) : (
            <>
              <button onClick={() => setPasting(true)} className="h-10 rounded-control px-2.5 text-[13px] font-semibold text-ink-soft hover:bg-linen" disabled={busy !== null}>
                Paste
              </button>
              <button onClick={() => writeMyself()} className="hidden h-10 rounded-control px-2.5 text-[13px] font-semibold text-ink-soft hover:bg-linen sm:block">
                Write it myself
              </button>
              <Button onClick={writeDraft} disabled={busy !== null || !me.ai_ready}>
                <Icon name="spark" className="h-4 w-4" />
                {busy === "draft" ? "Writing" : me.ai_ready ? "Write a reply" : "AI not connected"}
              </Button>
            </>
          )}
        </div>
      </div>
      {draft && (
        <button className="mx-auto mt-1.5 block py-1 text-center text-[12.5px] text-muted hover:text-ink" onClick={() => { setDraft(null); setReply(""); setMine(false); }}>
          Discard this draft
        </button>
      )}

      {confirming && !c.is_test && (
        <Sheet onClose={() => setConfirming(false)} title={`Send it in ${platformName(c.platform)}`}>
          <p className="text-[15px] text-muted">
            The desk copies your reply and opens this chat in {platformName(c.platform)}. Paste it there and tap send. The reply also stays here in the chat.
          </p>
          <div className="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
            <a
              href={c.open_url ?? (c.platform === "airbnb" ? "https://www.airbnb.com/hosting/inbox" : "https://admin.booking.com/")}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                if (busy) e.preventDefault();
                copyForPlatform();
              }}
              aria-disabled={busy !== null}
              className={buttonClass("primary", `flex-1 ${busy ? "pointer-events-none opacity-40" : ""}`)}
            >
              Copy and open {platformName(c.platform)}
            </a>
            <Button kind="quiet" onClick={copyForPlatform} disabled={busy !== null} className="flex-1">Copy only</Button>
          </div>
          {!c.open_url && <p className="mt-3 text-[12.5px] text-muted">This chat has no direct link yet, so it opens your {platformName(c.platform)} inbox.</p>}
        </Sheet>
      )}
      {confirming && Boolean(c.is_test) && (
        <Sheet onClose={() => setConfirming(false)} title="Save this reply as a test?">
          <p className="text-[15px] text-muted">
            This is a made-up test guest. Your reply is saved into the chat history only. It does not go anywhere.
          </p>
          <div className="mt-5 flex gap-2">
            <Button kind="quiet" onClick={() => setConfirming(false)} className="flex-1">Keep editing</Button>
            <Button onClick={send} disabled={busy !== null} className="flex-1">{busy === "send" ? "Saving" : "Save as test"}</Button>
          </div>
        </Sheet>
      )}
      {pasting && <PasteSheet conversationId={c.id} onClose={() => setPasting(false)} onDone={() => { setPasting(false); onChanged(); }} />}
      {attaching && <AttachSheet conversation={c} onClose={() => setAttaching(false)} onPick={(m) => insertLink(`${window.location.origin}${m.url}`)} />}
    </section>
  );
}

// ─── Attach a photo or video: a link to /m/<id> goes into the reply ─────────

function AttachSheet({ conversation: c, onClose, onPick }: { conversation: Detail["conversation"]; onClose: () => void; onPick: (m: MediaItem) => void }) {
  const [items, setItems] = useState<MediaItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const booked = c.status === "booked";

  useEffect(() => {
    if (!booked || !c.property_id) return;
    api<{ media: MediaItem[] }>(`/media?property_id=${encodeURIComponent(c.property_id)}`)
      .then((r) => setItems(r.media))
      .catch((e) => setError((e as Error).message));
  }, [booked, c.property_id]);

  const unitLink = c.property_id ? `#/units/${c.property_id}/media` : "#/units";

  return (
    <Sheet title="Attach a photo or video" onClose={onClose} wide>
      {!booked ? (
        <div className="rounded-card bg-wait-wash p-4 text-[14px] leading-[1.5] text-ink">
          <p className="font-semibold text-wait">Only after the guest books</p>
          <p className="mt-1">
            {platformName(c.platform)} hides links in messages until a booking is confirmed, so the guest would not see it. Attach works once this stay is booked.
            If they have booked, mark the chat as Booked first.
          </p>
        </div>
      ) : !c.property_id ? (
        <p className="text-[14px] text-muted">Choose the unit for this chat first.</p>
      ) : (
        <>
          <ErrorNote text={error} />
          {!items && !error && <Spinner label="Loading photos and videos" />}
          {items && items.length === 0 && (
            <div className="rounded-card border border-dashed border-line-strong px-5 py-8 text-center text-[14px]">
              <p className="font-semibold">No photos or videos for {c.property_name} yet.</p>
              <a href={unitLink} onClick={onClose} className="mt-2 inline-block font-semibold text-indigo">Add them in Units</a>
            </div>
          )}
          {items && items.length > 0 && (
            <>
              <p className="mb-3 text-[13px] text-muted">Tap one: a link to it goes into the reply. The guest opens it in the browser.</p>
              {folders(items).map(([folder, list]) => (
                <div key={folder || "_"} className="mb-4">
                  <h3 className="mb-2 flex items-center gap-1.5 text-[12.5px] font-medium text-muted">
                    <Icon name="folder" className="h-4 w-4" />
                    {folder || "No folder"}
                  </h3>
                  <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {list.map((m) => (
                      <li key={m.id}>
                        <button onClick={() => onPick(m)} className="group block w-full overflow-hidden rounded-control border border-line text-start hover:border-indigo">
                          <Thumb m={m} />
                          <span className="block truncate px-1.5 py-1 text-[11.5px] text-ink-soft">{m.name}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </>
          )}
        </>
      )}
    </Sheet>
  );
}

export function folders(items: MediaItem[]): [string, MediaItem[]][] {
  const out = new Map<string, MediaItem[]>();
  for (const m of items) out.set(m.folder, [...(out.get(m.folder) ?? []), m]);
  return [...out.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
}

export function Thumb({ m }: { m: MediaItem }) {
  return (
    <span className="relative block aspect-[4/3] bg-linen">
      {m.kind === "image" ? (
        <img src={m.file} alt="" loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <>
          <video src={`${m.file}#t=0.1`} preload="metadata" muted playsInline className="h-full w-full object-cover" />
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink/60 text-paper">
              <Icon name="play" className="h-4 w-4" />
            </span>
          </span>
        </>
      )}
    </span>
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
            className={`min-h-10 flex-1 rounded-control border text-sm ${role === r ? "border-indigo bg-indigo-wash font-semibold text-indigo-deep" : "border-line-strong bg-paper text-muted"}`}>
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
