import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type CalendarStay } from "../api";
import { Empty, ErrorNote, Icon, PlatformMark, Spinner, formatDay } from "../components/ui";
import { unitBg, useStore } from "../lib/store";

// Who arrives, who is staying and who leaves, per unit, read from the KASA calendar.

interface StayRow extends CalendarStay {
  property_id: string;
  conversation_id: string | null;
}

interface StaysData {
  connected: boolean;
  error: string | null;
  today: string;
  from: string;
  to: string;
  units: { id: string; name: string; group_name: string; has_calendar: boolean }[];
  stays: StayRow[];
}

const DAYS = 7;
const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const diffDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const weekday = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString([], { weekday: "short" });
const dayNum = (s: string) => new Date(`${s}T00:00:00`).getDate();

function label(s: StayRow): string {
  if (s.kind === "block") return s.channel === "airbnb" || s.channel === "booking" ? "Blocked" : "Closed";
  return s.guest ?? "Guest";
}

export function Stays() {
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<StaysData | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Only the newest week asked for may land on screen: quick taps on the arrows can finish out of order.
  const latest = useRef(0);
  const load = useCallback(async (weeks: number) => {
    const ticket = ++latest.current;
    setError(null);
    try {
      const first = await api<StaysData>(`/stays?days=${DAYS}`);
      const from = addDays(first.today, weeks * DAYS);
      const result = weeks === 0 ? first : await api<StaysData>(`/stays?days=${DAYS}&from=${from}`);
      if (ticket === latest.current) setData(result);
    } catch (e) {
      if (ticket === latest.current) setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    setData(null);
    load(offset);
  }, [offset, load]);

  const days = useMemo(() => (data ? Array.from({ length: DAYS }, (_, i) => addDays(data.from, i)) : []), [data]);

  return (
    <div className="h-full overflow-y-auto">
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-line bg-paper/95 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 backdrop-blur lg:px-6 lg:pt-4">
        <h1 className="text-[26px] font-bold tracking-[-0.02em] lg:text-[22px]">Stays</h1>
        <div className="ms-auto flex items-center gap-1">
          <button onClick={() => setOffset((o) => o - 1)} className="flex h-9 w-9 items-center justify-center rounded-control hover:bg-linen" aria-label="Week before">
            <Icon name="back" className="h-5 w-5 rtl:rotate-180" />
          </button>
          <button onClick={() => setOffset(0)} className={`h-9 rounded-control px-3 text-[13px] font-semibold ${offset === 0 ? "bg-ink text-paper" : "hover:bg-linen"}`}>
            {data ? `${formatDay(data.from)} to ${formatDay(addDays(data.from, DAYS - 1))}` : "This week"}
          </button>
          <button onClick={() => setOffset((o) => o + 1)} className="flex h-9 w-9 items-center justify-center rounded-control hover:bg-linen" aria-label="Week after">
            <Icon name="next" className="h-5 w-5 rtl:rotate-180" />
          </button>
        </div>
      </header>

      <div className="px-4 pt-3 lg:px-6"><ErrorNote text={error} /></div>
      {!data && !error && <Spinner label="Reading the calendar" />}
      {data && !data.connected && (
        <Empty title={data.error ? "The calendar could not be read right now." : "No calendar connected yet."}>
          {data.error ? "Try again in a minute." : "Stays come from the KASA calendar. Once it is connected, arrivals and departures show here."}
        </Empty>
      )}
      {data && data.connected && (
        <>
          {offset === 0 && <Today data={data} />}
          <Timeline data={data} days={days} />
          <Agenda data={data} days={days} />
        </>
      )}
    </div>
  );
}

function Today({ data }: { data: StaysData }) {
  const { units } = useStore();
  const guests = data.stays.filter((s) => s.kind === "booking");
  const groups: [string, StayRow[]][] = [
    ["Leaving today", guests.filter((s) => s.checkOut === data.today)],
    ["Arriving today", guests.filter((s) => s.checkIn === data.today)],
    ["Staying tonight", guests.filter((s) => s.checkIn < data.today && s.checkOut > data.today)],
  ];
  return (
    <section className="grid gap-3 px-4 pt-4 sm:grid-cols-3 lg:px-6" aria-label="Today">
      {groups.map(([title, list]) => (
        <div key={title} className="rounded-card border border-line p-3">
          <h2 className="text-[12.5px] font-medium text-muted">
            {title}
            <span className="ms-1.5 text-ink">{list.length || ""}</span>
          </h2>
          {list.length === 0 ? (
            <p className="mt-1.5 text-[13.5px] text-faint">Nobody</p>
          ) : (
            <ul className="mt-1.5 space-y-1.5">
              {list.map((s) => (
                <li key={s.id}>
                  <StayLine s={s} unitClass={unitBg(units, s.property_id)} unitName={data.units.find((u) => u.id === s.property_id)?.name ?? ""} />
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  );
}

function StayLine({ s, unitClass, unitName, note }: { s: StayRow; unitClass: string; unitName: string; note?: string }) {
  const body = (
    <span className="flex items-center gap-2 text-[13.5px]">
      <i className={`block h-2 w-2 shrink-0 rounded-[3px] ${unitClass}`} aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-semibold">{label(s)}</span>
        <span className="text-muted">, {unitName}{note ? `, ${note}` : ""}</span>
      </span>
      {(s.channel === "airbnb" || s.channel === "booking") && <PlatformMark platform={s.channel} size="xs" />}
    </span>
  );
  return s.conversation_id ? (
    <a href={`#/c/${s.conversation_id}`} className="block rounded-[6px] hover:bg-linen" title="Open the chat">{body}</a>
  ) : (
    body
  );
}

// The week as lanes, one per unit, on wider screens.
function Timeline({ data, days }: { data: StaysData; days: string[] }) {
  const { units } = useStore();
  const lanes = data.units.filter((u) => u.has_calendar);
  return (
    <section className="hidden px-6 pt-5 pb-8 md:block" aria-label="The week">
      <div className="overflow-hidden rounded-card border border-line">
        <div className="grid grid-cols-[150px_repeat(7,minmax(0,1fr))] border-b border-line bg-linen text-[12px]">
          <div className="px-3 py-2 text-muted">Unit</div>
          {days.map((d) => (
            <div key={d} className={`border-s border-line px-2 py-2 ${d === data.today ? "font-semibold text-indigo" : "text-muted"}`}>
              {weekday(d)} <span className={d === data.today ? "" : "text-ink"}>{dayNum(d)}</span>
            </div>
          ))}
        </div>
        {lanes.map((u) => {
          const mine = data.stays.filter((s) => s.property_id === u.id && s.checkOut >= data.from);
          return (
            <div key={u.id} className="grid grid-cols-[150px_repeat(7,minmax(0,1fr))] border-b border-line last:border-b-0">
              <div className="flex items-center gap-2 px-3 py-3 text-[13px] font-medium">
                <i className={`block h-2 w-2 rounded-[3px] ${unitBg(units, u.id)}`} aria-hidden />
                <span className="truncate">{u.name}</span>
              </div>
              <div className="relative col-span-7 grid min-h-[52px] grid-cols-7">
                {days.map((d) => (
                  <div key={d} className={`border-s border-line ${d === data.today ? "bg-indigo-wash/50" : ""}`} />
                ))}
                {mine.map((s) => {
                  // From noon of the arrival day to noon of the departure day, clipped to the week.
                  const sd = diffDays(data.from, s.checkIn);
                  const ed = diffDays(data.from, s.checkOut);
                  const startPct = sd < 0 ? 0 : ((sd + 0.5) / DAYS) * 100;
                  const endPct = ed >= DAYS ? 100 : ((ed + 0.5) / DAYS) * 100;
                  if (endPct <= 0 || startPct >= 100) return null;
                  const props = {
                    className: `absolute top-2.5 bottom-2.5 flex items-center gap-1.5 overflow-hidden rounded-[7px] px-2 text-[12px] font-semibold ${
                      s.kind === "block" ? "border border-dashed border-line-strong bg-linen text-muted" : `${unitBg(units, u.id)} text-paper`
                    }`,
                    style: { insetInlineStart: `calc(${startPct}% + 2px)`, insetInlineEnd: `calc(${100 - endPct}% + 2px)` },
                    title: `${label(s)}: ${formatDay(s.checkIn, true)} to ${formatDay(s.checkOut, true)}`,
                  };
                  const inner = (
                    <>
                      <span className="truncate">{label(s)}</span>
                      {s.kind === "booking" && s.nights > 0 && <span className="shrink-0 opacity-80">{s.nights}n</span>}
                    </>
                  );
                  return s.conversation_id ? (
                    <a key={s.id} href={`#/c/${s.conversation_id}`} {...props}>{inner}</a>
                  ) : (
                    <span key={s.id} {...props}>{inner}</span>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[12px] text-muted">From the KASA calendar. A bar runs from the afternoon of arrival to the morning of departure.</p>
    </section>
  );
}

// Day by day on the phone: who arrives and who leaves.
function Agenda({ data, days }: { data: StaysData; days: string[] }) {
  const { units } = useStore();
  const name = (id: string) => data.units.find((u) => u.id === id)?.name ?? "";
  const guests = data.stays.filter((s) => s.kind === "booking");
  return (
    <section className="px-4 pt-5 pb-8 md:hidden" aria-label="Day by day">
      <ol className="space-y-4">
        {days.map((d) => {
          const leaving = guests.filter((s) => s.checkOut === d);
          const arriving = guests.filter((s) => s.checkIn === d);
          return (
            <li key={d}>
              <h2 className={`text-[13px] font-semibold ${d === data.today ? "text-indigo" : "text-ink"}`}>
                {d === data.today ? "Today, " : ""}
                {formatDay(d, true)}
              </h2>
              {leaving.length + arriving.length === 0 ? (
                <p className="mt-1 text-[13px] text-faint">No arrivals or departures</p>
              ) : (
                <ul className="mt-1.5 space-y-1.5">
                  {leaving.map((s) => (
                    <li key={`out-${s.id}`} className="flex items-center gap-2">
                      <span className="w-[62px] shrink-0 rounded-tag bg-tag-trip-wash px-1.5 py-0.5 text-center text-[11px] font-semibold text-tag-trip">Leaves</span>
                      <span className="min-w-0 flex-1"><StayLine s={s} unitClass={unitBg(units, s.property_id)} unitName={name(s.property_id)} note={s.lateCheckOut ? `late checkout ${s.lateCheckOut}` : undefined} /></span>
                    </li>
                  ))}
                  {arriving.map((s) => (
                    <li key={`in-${s.id}`} className="flex items-center gap-2">
                      <span className="w-[62px] shrink-0 rounded-tag bg-ok-wash px-1.5 py-0.5 text-center text-[11px] font-semibold text-ok">Arrives</span>
                      <span className="min-w-0 flex-1"><StayLine s={s} unitClass={unitBg(units, s.property_id)} unitName={name(s.property_id)} note={`${s.nights} night${s.nights === 1 ? "" : "s"}${s.earlyCheckIn ? `, early ${s.earlyCheckIn}` : ""}`} /></span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
      <p className="mt-4 text-[12px] text-muted">From the KASA calendar.</p>
    </section>
  );
}
