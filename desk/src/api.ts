export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; keepalive?: boolean } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    credentials: "same-origin",
    keepalive: init.keepalive, // survives the page going to the background (opening Airbnb on iPhone)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event("desk:logged-out"));
    throw new ApiError((data as { error?: string }).error ?? `Request failed (${res.status}).`, res.status);
  }
  return data as T;
}

export type Status = "inquiry" | "booked" | "canceled" | "review" | "done";
export type Platform = "airbnb" | "booking";

export interface ConversationSummary {
  id: string;
  platform: Platform;
  guest_name: string;
  listing_title: string;
  check_in: string | null;
  check_out: string | null;
  status: Status;
  needs_reply: number;
  unread: number;
  is_test: number;
  last_message_at: string;
  last_preview: string;
  property_id: string | null;
  property_name: string | null;
  tags: string[];
}

export interface Message {
  id: string;
  role: "guest" | "host" | "system";
  body: string;
  body_host_language: string | null;
  source: "email" | "test" | "manual" | "desk";
  delivered: number;
  sent_at: string;
}

export interface Draft {
  id: string;
  tone: string;
  guest_language: string;
  reply: string;
  reply_host_language: string;
  notes?: string[]; // what to check before sending
  tags?: string[];
  better_unit?: string; // another unit the reply suggests instead
  better_reason?: string;
  checks?: { label: string; ok: boolean }[]; // the house rules the reply was checked against
  manual?: boolean; // the host is writing this one without the AI
}

export interface CalendarStay {
  id: string;
  unitId: string;
  channel: "airbnb" | "booking" | "direct" | "other";
  kind: "booking" | "block";
  guest: string | null;
  checkIn: string;
  checkOut: string;
  nights: number;
  checkOutKnown: boolean;
  ref: string | null;
  guests: number | null;
  pet: boolean;
  parking: boolean;
  earlyCheckIn: string | null;
  lateCheckOut: string | null;
  returning: boolean;
}

export interface MediaItem {
  id: string;
  property_id: string;
  folder: string;
  name: string;
  kind: "image" | "video";
  content_type: string;
  size: number;
  created_at: string;
  url: string; // the page guests open
  file: string; // the file itself (thumbnails)
}

export interface Property {
  id: string;
  group_id: string | null;
  group_name: string;
  name: string;
  airbnb_title: string;
  booking_title: string;
  check_in_time: string;
  check_out_time: string;
  wifi_name: string;
  wifi_password: string;
  parking: string;
  house_rules: string;
  extra_info: string;
  knowledge: string;
  booked_only: string;
  calendar_unit_id: string | null;
}

export interface Me {
  account_id: string;
  settings: { host_name: string; host_language: string; default_tone: string; signature: string };
  sending_enabled: boolean;
  ai_ready: boolean;
  drafts_today: number;
  draft_limit: number;
  tones: Record<string, string>;
  languages: Record<string, string>;
}

export interface MailboxStatus {
  connected: boolean;
  key_created_at: string | null;
  last_seen_at: string | null; // the Gmail script's last hand-over
  emails: number;
  last_email_at: string | null;
  real_chats: number;
  unsigned: number; // dropped: not signed by Airbnb or Booking.com
}
