import { useCallback, useEffect, useState } from "react";
import { api, type ConversationSummary } from "../api";
import { ErrorNote, NeedsReply, PlatformMark, Spinner, StatusChip, TestModeStrip, formatStay, formatWhen } from "../components/ui";

type View = "attention" | "all";

export function Inbox() {
  const [view, setView] = useState<View>("attention");
  const [items, setItems] = useState<ConversationSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ conversations: ConversationSummary[] }>(`/conversations?view=${view}`);
      setItems(r.conversations);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [view]);

  useEffect(() => {
    setItems(null);
    load();
    const timer = setInterval(() => document.visibilityState === "visible" && load(), 20_000);
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  return (
    <>
      <TestModeStrip />
      <header className="px-4 pt-5 pb-3">
        <h1 className="text-[28px] font-semibold leading-tight">Inbox</h1>
        <div className="mt-4 inline-flex rounded-control bg-paper p-1 shadow-lift" role="tablist" aria-label="Which conversations">
          {(
            [
              ["attention", "Needs you"],
              ["all", "All guests"],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={`min-h-9 rounded-control px-4 text-sm font-medium transition-colors ${view === v ? "bg-indigo text-paper" : "text-muted"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <div className="px-4">
        <ErrorNote text={error} />
      </div>
      {!items && !error && <Spinner label="Loading guests" />}
      {items && items.length === 0 && (
        <div className="mx-4 mt-6 rounded-sheet border border-dashed border-line px-6 py-10 text-center">
          <p className="font-medium">{view === "attention" ? "Nobody is waiting for you." : "No guest chats yet."}</p>
          <p className="mt-1 text-sm text-muted">
            {view === "attention" ? "New guest messages show up here." : "Load sample guests in the Test lab to try the desk."}
          </p>
          {view === "all" && (
            <a href="#/test" className="mt-4 inline-block text-sm font-medium text-indigo">
              Open the Test lab
            </a>
          )}
        </div>
      )}
      {items && items.length > 0 && (
        <ul className="mt-1 divide-y divide-line border-y border-line bg-paper">
          {items.map((c) => (
            <li key={c.id}>
              <a href={`#/c/${c.id}`} className="flex gap-3 px-4 py-3.5 active:bg-linen">
                <PlatformMark platform={c.platform} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className={`truncate text-[16px] ${c.unread ? "font-semibold" : "font-medium"}`}>{c.guest_name}</span>
                    {c.is_test ? <span className="text-[11px] text-wait">test</span> : null}
                    <span className="ml-auto shrink-0 text-xs text-muted">{formatWhen(c.last_message_at)}</span>
                  </div>
                  <div className="truncate text-[13px] text-muted">
                    {c.property_name ?? (c.listing_title || "No property yet")}
                    {c.check_in ? `, ${formatStay(c.check_in, c.check_out)}` : ""}
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <p dir="auto" className={`min-w-0 flex-1 truncate text-sm ${c.unread ? "text-ink" : "text-muted"}`}>
                      {c.last_preview}
                    </p>
                    {c.unread ? <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-indigo" aria-label="Unread" /> : null}
                    {c.needs_reply ? <NeedsReply /> : <StatusChip status={c.status} />}
                  </div>
                </div>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
