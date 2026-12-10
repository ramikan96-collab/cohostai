import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type Me } from "./api";
import { Spinner } from "./components/ui";
import { Login } from "./screens/Login";
import { Inbox } from "./screens/Inbox";
import { Conversation } from "./screens/Conversation";
import { TestLab } from "./screens/TestLab";
import { Properties } from "./screens/Properties";
import { Settings } from "./screens/Settings";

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

const TABS = [
  { path: "", label: "Inbox", icon: "M4 6h16M4 12h10M4 18h7" },
  { path: "test", label: "Test lab", icon: "M9 3v6l-5 9a2 2 0 0 0 2 3h12a2 2 0 0 0 2-3l-5-9V3M8 3h8" },
  { path: "properties", label: "Properties", icon: "M3 11l9-7 9 7M5 10v10h14V10" },
  { path: "settings", label: "Settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1c.6.5 1.3.9 2 1.2L10 21h4l.5-2.6c.7-.3 1.4-.7 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z" },
];

function TabBar({ current }: { current: string }) {
  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-paper/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
      <ul className="mx-auto flex max-w-[560px]">
        {TABS.map((t) => {
          const active = current === t.path;
          return (
            <li key={t.label} className="flex-1">
              <a
                href={`#/${t.path}`}
                aria-current={active ? "page" : undefined}
                className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${active ? "text-indigo" : "text-muted"}`}
              >
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={t.icon} />
                </svg>
                {t.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export default function App() {
  const route = useHashRoute();
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<"loading" | "in" | "out">("loading");

  const loadMe = useCallback(async () => {
    try {
      setMe(await api<Me>("/me"));
      setState("in");
    } catch (e) {
      setState(e instanceof ApiError && e.status === 401 ? "out" : "out");
    }
  }, []);

  useEffect(() => {
    loadMe();
    const out = () => setState("out");
    window.addEventListener("desk:logged-out", out);
    return () => window.removeEventListener("desk:logged-out", out);
  }, [loadMe]);

  if (state === "loading") return <Spinner label="Opening the desk" />;
  if (state === "out" || !me) return <Login onDone={loadMe} />;

  const [section, id] = route;
  if (section === "c" && id) return <Conversation id={id} me={me} />;

  const tab = section === "test" || section === "properties" || section === "settings" ? section : "";
  return (
    <div className="mx-auto min-h-full max-w-[560px] pb-24">
      {tab === "" && <Inbox />}
      {tab === "test" && <TestLab />}
      {tab === "properties" && <Properties openId={id} />}
      {tab === "settings" && <Settings me={me} onSaved={loadMe} />}
      <TabBar current={tab} />
    </div>
  );
}
