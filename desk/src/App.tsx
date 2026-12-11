import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type Me } from "./api";
import { Icon, Spinner, type IconName } from "./components/ui";
import { StoreProvider, needsReplyCount, unitBg, useStore } from "./lib/store";
import { Login } from "./screens/Login";
import { Inbox } from "./screens/Inbox";
import { Stays } from "./screens/Stays";
import { Properties } from "./screens/Properties";
import { Settings } from "./screens/Settings";
import { TestLab } from "./screens/TestLab";

function useHashRoute(): string[] {
  const read = () => window.location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [parts, setParts] = useState(read);
  useEffect(() => {
    const on = () => setParts(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return parts;
}

export const go = (path: string) => {
  window.location.hash = path;
};

type Section = "inbox" | "stays" | "units" | "settings";

const NAV: { section: Section; path: string; label: string; icon: IconName }[] = [
  { section: "inbox", path: "#/", label: "Inbox", icon: "inbox" },
  { section: "stays", path: "#/stays", label: "Stays", icon: "stays" },
  { section: "units", path: "#/units", label: "Units", icon: "units" },
  { section: "settings", path: "#/settings", label: "Settings", icon: "settings" },
];

// Old addresses keep working: #/properties is now #/units, #/test lives under Settings.
function sectionOf(route: string[]): Section {
  const s = route[0] ?? "";
  if (s === "stays") return "stays";
  if (s === "units" || s === "properties") return "units";
  if (s === "settings" || s === "test") return "settings";
  return "inbox";
}

function Sidebar({ section }: { section: Section }) {
  const { chats, units, unitFilter, setUnitFilter } = useStore();
  const waiting = needsReplyCount(chats);
  const groups = new Map<string, typeof units>();
  for (const u of units) groups.set(u.group_name || "Other", [...(groups.get(u.group_name || "Other") ?? []), u]);
  return (
    <aside className="hidden w-[220px] shrink-0 flex-col gap-0.5 border-e border-line bg-linen px-3 py-4 lg:flex" aria-label="Desk">
      <a href="#/" className="mx-1.5 mb-5 flex items-center gap-2 text-[15px] font-bold" onClick={() => setUnitFilter(null)}>
        <span className="flex h-7 w-7 items-center justify-center rounded-[8px] bg-indigo text-paper">
          <Icon name="units" className="h-4 w-4" strokeWidth={2.2} />
        </span>
        CohostAI
      </a>
      <nav className="flex flex-col gap-0.5">
        {NAV.map((n) => {
          const on = section === n.section;
          return (
            <a
              key={n.section}
              href={n.path}
              aria-current={on ? "page" : undefined}
              onClick={() => n.section === "inbox" && setUnitFilter(null)}
              className={`flex items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-[13.5px] ${on ? "bg-paper font-semibold text-ink shadow-nav" : "text-ink-soft hover:bg-paper/60"}`}
            >
              <Icon name={n.icon} className="h-[18px] w-[18px]" strokeWidth={on ? 2.1 : 1.8} />
              <span className="flex-1">{n.label}</span>
              {n.section === "inbox" && waiting > 0 && (
                <span className="rounded-full bg-indigo px-[7px] py-px text-[11.5px] font-semibold text-paper" aria-label={`${waiting} need a reply`}>
                  {waiting}
                </span>
              )}
            </a>
          );
        })}
      </nav>
      {[...groups.entries()].map(([group, list]) => (
        <div key={group} className="mt-4">
          <p className="mx-2.5 mb-1 text-[12px] font-medium text-muted">{group}</p>
          {list.map((u) => {
            const count = chats?.filter((c) => c.property_id === u.id && c.needs_reply).length ?? 0;
            const on = unitFilter === u.id && section === "inbox";
            return (
              <button
                key={u.id}
                onClick={() => {
                  setUnitFilter(on ? null : u.id);
                  go("/");
                }}
                aria-pressed={on}
                className={`flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-start text-[13px] ${on ? "bg-paper font-semibold text-ink shadow-nav" : "text-ink-soft hover:bg-paper/60"}`}
              >
                <i className={`block h-2 w-2 rounded-[3px] ${unitBg(units, u.id)}`} aria-hidden />
                <span className="flex-1 truncate">{u.name}</span>
                <span className="text-[12px] text-muted">{count || ""}</span>
              </button>
            );
          })}
        </div>
      ))}
      <p className="mx-2.5 mt-auto pt-6 text-[11.5px] leading-snug text-muted">The desk never sends. You send replies in Airbnb or Booking.com.</p>
    </aside>
  );
}

function TabBar({ section }: { section: Section }) {
  const { chats } = useStore();
  const waiting = needsReplyCount(chats);
  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="Desk">
      <ul className="mx-auto flex max-w-[640px]">
        {NAV.map((n) => {
          const on = section === n.section;
          return (
            <li key={n.section} className="flex-1">
              <a href={n.path} aria-current={on ? "page" : undefined} className={`relative flex flex-col items-center gap-0.5 pt-2 pb-1.5 text-[11px] font-medium ${on ? "text-indigo" : "text-muted"}`}>
                <Icon name={n.icon} className="h-6 w-6" strokeWidth={on ? 2.1 : 1.7} />
                {n.label}
                {n.section === "inbox" && waiting > 0 && (
                  <span className="absolute top-1 start-[calc(50%+6px)] min-w-[18px] rounded-full bg-indigo px-1 text-center text-[10.5px] leading-[18px] font-semibold text-paper" aria-label={`${waiting} need a reply`}>
                    {waiting}
                  </span>
                )}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Desk({ me, reloadMe }: { me: Me; reloadMe: () => void }) {
  const route = useHashRoute();
  const section = sectionOf(route);
  const [first, second, third] = route;
  // Inside a chat on the phone, the chat has the whole screen: no tab bar.
  const inChat = section === "inbox" && first === "c" && Boolean(second);
  return (
    <div className="flex h-dvh overflow-hidden">
      <Sidebar section={section} />
      <main className={`min-w-0 flex-1 overflow-hidden ${inChat ? "" : "pb-[calc(58px+env(safe-area-inset-bottom))] lg:pb-0"}`}>
        {section === "inbox" && <Inbox me={me} openId={first === "c" ? (second ?? null) : null} />}
        {section === "stays" && <Stays />}
        {section === "units" && <Properties openId={second} tab={third} />}
        {section === "settings" && (first === "test" || second === "test" ? <TestLab /> : <Settings me={me} onSaved={reloadMe} />)}
      </main>
      {!inChat && <TabBar section={section} />}
    </div>
  );
}

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<"loading" | "in" | "out" | "error">("loading");
  const [error, setError] = useState<string | null>(null);

  const loadMe = useCallback(async () => {
    try {
      setMe(await api<Me>("/me"));
      setState("in");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setState("out");
      else {
        setError((e as Error).message);
        setState("error");
      }
    }
  }, []);

  useEffect(() => {
    loadMe();
    const out = () => setState("out");
    window.addEventListener("desk:logged-out", out);
    return () => window.removeEventListener("desk:logged-out", out);
  }, [loadMe]);

  if (state === "loading") return <Spinner label="Opening the desk" />;
  if (state === "error")
    return (
      <div className="mx-auto max-w-[420px] px-6 py-16 text-center">
        <p className="font-semibold">The desk could not open.</p>
        <p className="mt-1 text-sm text-muted">{error}</p>
        <button className="mt-4 text-sm font-semibold text-indigo" onClick={() => { setState("loading"); loadMe(); }}>
          Try again
        </button>
      </div>
    );
  if (state === "out" || !me) return <Login onDone={loadMe} />;
  return (
    <StoreProvider>
      <Desk me={me} reloadMe={loadMe} />
    </StoreProvider>
  );
}
