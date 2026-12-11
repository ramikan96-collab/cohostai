import { useEffect, useMemo, useState } from "react";
import type { ConversationSummary, Me } from "../api";
import { Avatar, DemoMark, Empty, ErrorNote, Icon, Spinner, StatusChip, Tags, formatStay, formatWhen, nightsBetween } from "../components/ui";
import { needsReplyCount, unitBg, useStore } from "../lib/store";
import { Conversation } from "./Conversation";

type View = "reply" | "all" | "booked" | "done";

const VIEWS: { v: View; label: string }[] = [
  { v: "reply", label: "Needs reply" },
  { v: "all", label: "All" },
  { v: "booked", label: "Booked" },
  { v: "done", label: "Done" },
];

function inView(c: ConversationSummary, v: View): boolean {
  if (v === "reply") return Boolean(c.needs_reply);
  if (v === "booked") return c.status === "booked";
  if (v === "done") return c.status === "done" || c.status === "canceled";
  return true;
}

function matches(c: ConversationSummary, q: string): boolean {
  if (!q) return true;
  const hay = [c.guest_name, c.property_name ?? "", c.listing_title, c.last_preview, ...c.tags].join(" ").toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .every((w) => hay.includes(w));
}

export function Inbox({ me, openId }: { me: Me; openId: string | null }) {
  return (
    <div className="flex h-full">
      <section className={`${openId ? "hidden lg:flex" : "flex"} w-full flex-col border-e border-line lg:w-[340px] lg:shrink-0`} aria-label="Guests">
        <ChatList openId={openId} />
      </section>
      <section className={`${openId ? "flex" : "hidden lg:flex"} min-w-0 flex-1 flex-col`} aria-label="Chat">
        {openId ? (
          <Conversation key={openId} id={openId} me={me} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center bg-canvas px-8 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-wash text-indigo">
              <Icon name="inbox" className="h-6 w-6" />
            </span>
            <p className="mt-3 font-semibold">Pick a guest to answer</p>
            <p className="mt-1 max-w-[320px] text-sm text-muted">The AI writes the reply in the guest's language, with a copy in yours.</p>
          </div>
        )}
      </section>
    </div>
  );
}

function ChatList({ openId }: { openId: string | null }) {
  const { chats, chatsError, units, unitFilter, setUnitFilter } = useStore();
  const [view, setView] = useState<View | null>(null);
  const [q, setQ] = useState("");
  const waiting = needsReplyCount(chats);

  // Start on "Needs reply" when someone is waiting, otherwise show every chat.
  useEffect(() => {
    if (view === null && chats) setView(waiting > 0 ? "reply" : "all");
  }, [chats, view, waiting]);

  const shown = useMemo(
    () => (chats ?? []).filter((c) => (!unitFilter || c.property_id === unitFilter) && inView(c, view ?? "all") && matches(c, q.trim())),
    [chats, unitFilter, view, q],
  );
  const unitName = units.find((u) => u.id === unitFilter)?.name;

  return (
    <>
      <header className="shrink-0 pt-[max(1rem,env(safe-area-inset-top))] lg:pt-3.5">
        <div className="flex items-baseline justify-between px-4 lg:hidden">
          <h1 className="text-[26px] font-bold tracking-[-0.02em]">Inbox</h1>
          {unitName && <span className="text-sm text-muted">{unitName}</span>}
        </div>
        {/* Units on the phone (the laptop has them in the sidebar). */}
        <div className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto px-4 lg:hidden" role="group" aria-label="Units">
          <button onClick={() => setUnitFilter(null)} aria-pressed={!unitFilter} className={`shrink-0 rounded-full px-3 py-1.5 text-[12.5px] ${!unitFilter ? "bg-ink text-paper" : "bg-linen text-ink-soft"}`}>
            All units
          </button>
          {units.map((u) => (
            <button
              key={u.id}
              onClick={() => setUnitFilter(unitFilter === u.id ? null : u.id)}
              aria-pressed={unitFilter === u.id}
              className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] ${unitFilter === u.id ? "bg-ink text-paper" : "bg-linen text-ink-soft"}`}
            >
              <i className={`block h-[7px] w-[7px] rounded-[2px] ${unitBg(units, u.id)}`} aria-hidden />
              {u.name}
            </button>
          ))}
        </div>
        <label className="mx-4 mt-3 flex items-center gap-2 rounded-[9px] bg-linen px-3 py-2 lg:mt-0">
          <Icon name="search" className="h-4 w-4 text-faint" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search guests, units, words"
            className="w-full bg-transparent text-[14px] placeholder:text-faint focus:outline-none"
            aria-label="Search guests, units, words"
          />
        </label>
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto border-b border-line px-4 py-2.5" role="tablist" aria-label="Which chats">
          {VIEWS.map(({ v, label }) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={`shrink-0 rounded-full px-3 py-1 text-[12.5px] ${view === v ? "bg-ink font-medium text-paper" : "text-muted hover:bg-linen"}`}
            >
              {label}
              {v === "reply" && waiting > 0 ? ` ${waiting}` : ""}
            </button>
          ))}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-4 pt-3 empty:hidden">
          <ErrorNote text={chats ? null : chatsError} />
        </div>
        {!chats && !chatsError && <Spinner label="Loading guests" />}
        {chats && shown.length === 0 && (
          <Empty title={q ? "No chat matches that search." : view === "reply" ? "Nobody is waiting for you." : "No chats here yet."}>
            {view === "reply" && chats.length > 0 ? (
              <button className="mt-2 font-semibold text-indigo" onClick={() => setView("all")}>
                See all chats
              </button>
            ) : chats.length === 0 ? (
              <span>
                New guest messages land here. To try the desk, load sample guests in{" "}
                <a href="#/settings/test" className="font-semibold text-indigo">
                  Settings, Test lab
                </a>
                .
              </span>
            ) : null}
          </Empty>
        )}
        <ul>
          {shown.map((c) => (
            <ChatRow key={c.id} c={c} selected={c.id === openId} />
          ))}
        </ul>
      </div>
    </>
  );
}

function ChatRow({ c, selected }: { c: ConversationSummary; selected: boolean }) {
  const { units } = useStore();
  const nights = nightsBetween(c.check_in, c.check_out);
  const where = c.property_name ?? (c.listing_title || "Unit not known yet");
  const when = c.check_in ? (nights ? `${formatStay(c.check_in, c.check_out)}, ${nights} night${nights === 1 ? "" : "s"}` : formatStay(c.check_in, c.check_out)) : "";
  return (
    <li>
      <a
        href={`#/c/${c.id}`}
        aria-current={selected ? "true" : undefined}
        className={`relative flex gap-3 border-b border-line px-4 py-3 ${selected ? "bg-indigo-wash before:absolute before:inset-y-0 before:start-0 before:w-[3px] before:bg-indigo" : "hover:bg-linen/70 active:bg-linen"}`}
      >
        <Avatar name={c.guest_name} colorClass={unitBg(units, c.property_id)} platform={c.platform} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className={`truncate text-[14.5px] ${c.unread ? "font-bold" : "font-semibold"}`}>{c.guest_name}</span>
            {c.is_test ? <DemoMark /> : null}
            <span className={`ms-auto shrink-0 text-[12px] ${c.unread ? "font-semibold text-indigo" : "text-muted"}`}>{formatWhen(c.last_message_at)}</span>
          </div>
          <div className="truncate text-[12.5px] text-muted">
            {where}
            {when ? `, ${when}` : ""}
          </div>
          <div className="mt-[3px] flex items-center gap-2">
            <p dir="auto" className={`min-w-0 flex-1 truncate text-start text-[13px] ${c.unread ? "text-ink" : "text-ink-soft"}`}>
              {c.last_preview || "No message text"}
            </p>
            {c.needs_reply ? <span className="h-2 w-2 shrink-0 rounded-full bg-indigo" aria-label="Needs a reply" role="img" /> : null}
          </div>
          {(c.tags.length > 0 || c.status !== "inquiry") && (
            <div className="mt-1.5 flex flex-wrap items-center gap-[5px]">
              {c.status !== "inquiry" && <StatusChip status={c.status} />}
              {c.tags.length > 0 && <Tags tags={c.tags} className="contents" />}
            </div>
          )}
        </div>
      </a>
    </li>
  );
}
