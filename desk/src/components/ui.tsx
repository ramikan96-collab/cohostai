import type { ReactNode } from "react";
import type { Platform, Status } from "../api";

export function PlatformMark({ platform, size = "md" }: { platform: Platform; size?: "sm" | "md" }) {
  const dim = size === "sm" ? "h-5 w-5 text-[11px]" : "h-10 w-10 text-base";
  const color = platform === "airbnb" ? "bg-airbnb" : "bg-booking";
  return (
    <span
      className={`${dim} ${color} inline-flex shrink-0 items-center justify-center rounded-control font-semibold text-paper`}
      title={platform === "airbnb" ? "Airbnb" : "Booking.com"}
      aria-label={platform === "airbnb" ? "Airbnb" : "Booking.com"}
    >
      {platform === "airbnb" ? "A" : "B"}
    </span>
  );
}

const STATUS: Record<Status, { label: string; cls: string }> = {
  inquiry: { label: "Inquiry", cls: "bg-linen text-muted" },
  booked: { label: "Booked", cls: "bg-ok-wash text-ok" },
  canceled: { label: "Canceled", cls: "bg-stop-wash text-stop" },
  review: { label: "Review", cls: "bg-wait-wash text-wait" },
  done: { label: "Done", cls: "bg-linen text-muted" },
};

export const STATUS_LABEL = Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [k, v.label])) as Record<Status, string>;

export function StatusChip({ status }: { status: Status }) {
  const s = STATUS[status] ?? STATUS.done;
  return <span className={`${s.cls} inline-block rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap`}>{s.label}</span>;
}

export function NeedsReply() {
  return <span className="inline-block rounded-full bg-indigo px-2 py-0.5 text-xs font-medium whitespace-nowrap text-paper">Needs reply</span>;
}

export function TestModeStrip() {
  return (
    <div className="bg-wait-wash px-4 py-1.5 text-center text-xs font-medium text-wait" role="status">
      Test mode: nothing is sent to guests.
    </div>
  );
}

export function Button({
  children,
  onClick,
  kind = "primary",
  disabled,
  type = "button",
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  kind?: "primary" | "quiet" | "danger";
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
}) {
  const styles = {
    primary: "bg-indigo text-paper active:bg-indigo-deep disabled:opacity-40",
    quiet: "bg-paper text-ink border border-line active:bg-linen disabled:opacity-40",
    danger: "bg-paper text-stop border border-line active:bg-stop-wash disabled:opacity-40",
  }[kind];
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={`${styles} min-h-11 rounded-control px-4 text-[15px] font-medium transition-colors ${className}`}>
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
  "w-full rounded-control border border-line bg-paper px-3 py-2.5 text-[15px] text-ink placeholder:text-muted focus:border-indigo focus:outline-none";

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

export function formatWhen(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const diffDays = (now.getTime() - d.getTime()) / 86_400_000;
  if (diffDays < 6) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}

export function formatStay(checkIn: string | null, checkOut: string | null): string {
  if (!checkIn) return "";
  const f = (s: string) => new Date(s + "T00:00:00").toLocaleDateString([], { day: "numeric", month: "short" });
  return checkOut ? `${f(checkIn)} to ${f(checkOut)}` : `from ${f(checkIn)}`;
}
