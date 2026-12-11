import { useEffect, type ReactNode } from "react";
import type { Platform, Status } from "../api";
import { tagKind, type TagKind } from "../../shared/tags";

// ─── Icons (24px grid, stroke) ──────────────────────────────────────────────

const ICONS = {
  inbox: "M4 13h4l1.5 3h5L16 13h4M5 5h14l1 8v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5l1-8z",
  stays: "M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 12h3M8 16h6",
  units: "M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1c.6.5 1.3.9 2 1.2L10 21h4l.5-2.6c.7-.3 1.4-.7 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z",
  back: "M15 5l-7 7 7 7",
  next: "M9 5l7 7-7 7",
  clip: "M20 11.5l-7.8 7.8a4.5 4.5 0 0 1-6.4-6.4l8.1-8.1a3 3 0 0 1 4.2 4.2l-8.1 8.1a1.5 1.5 0 0 1-2.1-2.1l7.4-7.4",
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z",
  check: "M5 12.5l4.5 4.5L19 7.5",
  alert: "M12 8v5M12 16.5v.5M10.3 3.9L2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
  close: "M6 6l12 12M18 6L6 18",
  plus: "M12 5v14M5 12h14",
  upload: "M12 16V4M7 9l5-5 5 5M5 20h14",
  link: "M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  play: "M8 5v14l11-7L8 5z",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z",
  panel: "M4 5h16v14H4zM15 5v14",
  car: "M5 16h14M6 16l1.5-5.5A2 2 0 0 1 9.4 9h5.2a2 2 0 0 1 1.9 1.5L18 16v3H6v-3zM8 19v1M16 19v1",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  people: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14a6 6 0 0 1 3.5 6",
  logout: "M15 4h4v16h-4M10 16l-4-4 4-4M6 12h10",
  flask: "M9 3v6l-5 9a2 2 0 0 0 2 3h12a2 2 0 0 0 2-3l-5-9V3M8 3h8",
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, className = "h-5 w-5", strokeWidth = 1.8 }: { name: IconName; className?: string; strokeWidth?: number }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

// ─── Platform, status, tags ─────────────────────────────────────────────────

export function PlatformMark({ platform, size = "md" }: { platform: Platform; size?: "xs" | "sm" | "md" }) {
  const dim = { xs: "h-[18px] w-[18px] text-[9.5px]", sm: "h-5 w-5 text-[11px]", md: "h-8 w-8 text-sm" }[size];
  const shape = platform === "airbnb" ? "bg-airbnb rounded-full" : "bg-booking rounded-[5px]";
  const name = platform === "airbnb" ? "Airbnb" : "Booking.com";
  return (
    <span className={`${dim} ${shape} inline-flex shrink-0 items-center justify-center font-extrabold text-paper`} title={name} aria-label={name} role="img">
      {platform === "airbnb" ? "a" : "B"}
    </span>
  );
}

export function Avatar({ name, colorClass, platform, size = "md" }: { name: string; colorClass: string; platform?: Platform; size?: "sm" | "md" }) {
  const dim = size === "sm" ? "h-9 w-9 text-[14px]" : "h-11 w-11 text-[16px]";
  return (
    <span className={`${dim} ${colorClass} relative inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-paper`}>
      <span aria-hidden className="-translate-x-px -translate-y-px rtl:translate-x-px">{(name.trim()[0] ?? "?").toUpperCase()}</span>
      {platform && (
        <span className="absolute -end-1.5 -bottom-1 rounded-full ring-2 ring-paper">
          <PlatformMark platform={platform} size="xs" />
        </span>
      )}
    </span>
  );
}

const STATUS: Record<Status, { label: string; cls: string }> = {
  inquiry: { label: "Question, not booked", cls: "bg-wait-wash text-wait" },
  booked: { label: "Booked", cls: "bg-ok-wash text-ok" },
  canceled: { label: "Canceled", cls: "bg-stop-wash text-stop" },
  review: { label: "Review", cls: "bg-tag-guests-wash text-tag-guests" },
  done: { label: "Done", cls: "bg-linen text-muted" },
};

export const STATUS_LABEL = Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [k, v.label])) as Record<Status, string>;

export function StatusChip({ status, short = false }: { status: Status; short?: boolean }) {
  const s = STATUS[status] ?? STATUS.done;
  return (
    <span className={`${s.cls} inline-block rounded-tag px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap`}>
      {short && status === "inquiry" ? "Question" : s.label}
    </span>
  );
}

export function NeedsReply() {
  return <span className="inline-block rounded-tag bg-indigo px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap text-paper">Needs reply</span>;
}

const TAG_CLS: Record<TagKind, string> = {
  pet: "bg-tag-pet-wash text-tag-pet",
  price: "bg-tag-price-wash text-tag-price",
  guests: "bg-tag-guests-wash text-tag-guests",
  trip: "bg-tag-trip-wash text-tag-trip",
  park: "bg-tag-park-wash text-tag-park",
  other: "bg-tag-other-wash text-tag-other",
};

export function Tag({ tag }: { tag: string }) {
  return <span className={`${TAG_CLS[tagKind(tag)]} inline-block rounded-tag px-[7px] py-[2px] text-[11.5px] font-medium whitespace-nowrap`}>{tag}</span>;
}

export function Tags({ tags, className = "" }: { tags: string[]; className?: string }) {
  if (!tags.length) return null;
  return (
    <div className={`flex flex-wrap gap-[5px] ${className}`} aria-label="What the guest wants">
      {tags.map((t) => (
        <Tag key={t} tag={t} />
      ))}
    </div>
  );
}

export function DemoMark() {
  return <span className="rounded-tag border border-line-strong px-1.5 text-[10.5px] font-medium text-muted">Demo</span>;
}

export function TestModeStrip({ className = "" }: { className?: string }) {
  return (
    <div className={`bg-wait-wash px-4 py-1.5 text-center text-xs font-medium text-wait ${className}`} role="status">
      Test guest: made up, nothing is sent.
    </div>
  );
}

// ─── Controls ───────────────────────────────────────────────────────────────

// Button looks, also for links that act as buttons.
export function buttonClass(kind: "primary" | "quiet" | "soft" | "danger" = "primary", className = ""): string {
  const styles = {
    primary: "bg-indigo text-paper hover:bg-indigo-deep active:bg-indigo-deep disabled:opacity-40",
    quiet: "bg-paper text-ink border border-line-strong hover:bg-linen active:bg-linen disabled:opacity-40",
    soft: "bg-linen text-ink hover:bg-line active:bg-line disabled:opacity-40",
    danger: "bg-paper text-stop border border-line-strong hover:bg-stop-wash active:bg-stop-wash disabled:opacity-40",
  }[kind];
  return `${styles} inline-flex min-h-10 items-center justify-center gap-1.5 rounded-control px-3.5 text-[14px] font-semibold transition-colors ${className}`;
}

export function Button({
  children,
  onClick,
  kind = "primary",
  disabled,
  type = "button",
  className = "",
  label,
}: {
  children: ReactNode;
  onClick?: () => void;
  kind?: "primary" | "quiet" | "soft" | "danger";
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
  label?: string;
}) {
  return (
    <button type={type} onClick={onClick} disabled={disabled} aria-label={label} className={buttonClass(kind, className)}>
      {children}
    </button>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-ink">{label}</span>
      {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      <span className="mt-1.5 block">{children}</span>
    </label>
  );
}

export const inputCls =
  "w-full rounded-control border border-line-strong bg-paper px-3 py-2.5 text-[15px] text-ink placeholder:text-faint focus:border-indigo focus:outline-none";

export function ErrorNote({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="alert" className="rounded-control bg-stop-wash px-3 py-2 text-sm text-stop">
      {text}
    </p>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted" role="status">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-indigo" aria-hidden />
      {label}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mx-4 mt-6 rounded-card border border-dashed border-line-strong px-6 py-10 text-center">
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  );
}

// A sheet from the bottom on the phone, a centred dialog on the laptop.
export function Sheet({ title, children, onClose, wide = false }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 lg:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`slip-in flex max-h-[88dvh] w-full flex-col rounded-t-sheet bg-paper lg:rounded-sheet ${wide ? "lg:max-w-[640px]" : "lg:max-w-[480px]"}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-5 pt-4 pb-2">
          <h2 className="flex-1 text-[17px] font-semibold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="-me-2 flex h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-linen">
            <Icon name="close" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>
  );
}

// ─── Dates ──────────────────────────────────────────────────────────────────

export function formatWhen(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const mins = Math.round((now.getTime() - d.getTime()) / 60_000);
  if (mins >= 0 && mins < 60) return mins < 1 ? "now" : `${mins}m`;
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const diffDays = (now.getTime() - d.getTime()) / 86_400_000;
  if (diffDays < 6) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}

const day = (s: string) => new Date(`${s}T00:00:00`);

export function formatDay(s: string, withWeekday = false): string {
  return day(s).toLocaleDateString([], withWeekday ? { weekday: "short", day: "numeric", month: "short" } : { day: "numeric", month: "short" });
}

export function nightsBetween(checkIn: string | null, checkOut: string | null): number | null {
  if (!checkIn || !checkOut) return null;
  const n = Math.round((day(checkOut).getTime() - day(checkIn).getTime()) / 86_400_000);
  return n > 0 ? n : null;
}

export function formatStay(checkIn: string | null, checkOut: string | null): string {
  if (!checkIn) return "";
  return checkOut ? `${formatDay(checkIn)} to ${formatDay(checkOut)}` : `from ${formatDay(checkIn)}`;
}
