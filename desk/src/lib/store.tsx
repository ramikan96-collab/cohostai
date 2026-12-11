import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type ConversationSummary, type Property } from "../api";

// One place that knows the chats and the units, so the sidebar, the tab bar badge, the list and
// the chat all agree. It refreshes every 20 seconds while the page is visible, and whenever a
// screen says something changed (refresh()).
interface Store {
  chats: ConversationSummary[] | null;
  chatsError: string | null;
  units: Property[];
  refresh: () => void;
  unitFilter: string | null; // a property id, or null for all units
  setUnitFilter: (id: string | null) => void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [chats, setChats] = useState<ConversationSummary[] | null>(null);
  const [chatsError, setChatsError] = useState<string | null>(null);
  const [units, setUnits] = useState<Property[]>([]);
  const [unitFilter, setUnitFilter] = useState<string | null>(null);
  const busy = useRef(false);
  const again = useRef(false);

  const refresh = useCallback(async (): Promise<void> => {
    // A refresh asked for while one is running runs right after it, so a change is never lost.
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    try {
      const [c, p] = await Promise.all([
        api<{ conversations: ConversationSummary[] }>("/conversations?view=all"),
        api<{ properties: Property[] }>("/properties"),
      ]);
      setChats(c.conversations);
      setUnits(p.properties);
      setChatsError(null);
    } catch (e) {
      setChatsError((e as Error).message);
    } finally {
      busy.current = false;
      if (again.current) {
        again.current = false;
        void refresh();
      }
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(() => document.visibilityState === "visible" && refresh(), 20_000);
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  const value = useMemo(() => ({ chats, chatsError, units, refresh, unitFilter, setUnitFilter }), [chats, chatsError, units, refresh, unitFilter]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside StoreProvider");
  return s;
}

// Tailwind only ships classes it can see written out, so each unit colour is spelled in full.
const UNIT_BG = ["bg-unit-1", "bg-unit-2", "bg-unit-3", "bg-unit-4", "bg-unit-5", "bg-unit-6"];
const UNIT_TEXT = ["text-unit-1", "text-unit-2", "text-unit-3", "text-unit-4", "text-unit-5", "text-unit-6"];

export function unitIndex(units: Property[], id: string | null | undefined): number {
  const i = units.findIndex((u) => u.id === id);
  return i < 0 ? UNIT_BG.length - 1 : i % UNIT_BG.length;
}
export const unitBg = (units: Property[], id: string | null | undefined) => UNIT_BG[unitIndex(units, id)];
export const unitText = (units: Property[], id: string | null | undefined) => UNIT_TEXT[unitIndex(units, id)];

export const needsReplyCount = (chats: ConversationSummary[] | null) => chats?.filter((c) => c.needs_reply).length ?? 0;
