import { useCallback, useEffect, useRef, useState } from "react";
import { api, type MediaItem, type Property } from "../api";
import { Button, Empty, ErrorNote, Field, Icon, Sheet, Spinner, inputCls } from "../components/ui";
import { unitBg, useStore } from "../lib/store";
import { uploadMedia } from "../lib/upload";
import { Thumb, folders } from "./Conversation";

// Units: what the AI knows about each one, and its photos and videos for guests.

type FieldKey = Exclude<keyof Property, "id" | "group_id" | "group_name" | "calendar_unit_id">;
const FIELDS: { key: FieldKey; label: string; hint?: string; long?: boolean; tall?: boolean; secret?: boolean }[] = [
  { key: "name", label: "Name" },
  { key: "airbnb_title", label: "Airbnb listing title", hint: "Exactly as it appears in Airbnb emails, so messages find this unit." },
  { key: "booking_title", label: "Booking.com property name", hint: "Exactly as it appears in Booking.com emails." },
  { key: "check_in_time", label: "Check-in time", hint: "For example: from 15:00, self check-in with a lockbox." },
  { key: "check_out_time", label: "Check-out time" },
  { key: "wifi_name", label: "Wi-Fi name" },
  { key: "wifi_password", label: "Wi-Fi password", hint: "The AI only sees it for booked guests.", secret: true },
  { key: "parking", label: "Parking", long: true },
  { key: "house_rules", label: "House rules", long: true },
  { key: "extra_info", label: "Anything else guests ask about", hint: "Directions, shelter, beach, shops, early check-in policy, pets.", long: true },
  { key: "knowledge", label: "What the AI knows about this unit", hint: "Filled in from the guest-reply skill. Importing the skill again replaces it.", long: true, tall: true },
  { key: "booked_only", label: "Only for booked guests", hint: "Arrival steps and keys. The AI sees this only once the guest has booked.", long: true, tall: true },
];

export function Properties({ openId, tab }: { openId?: string; tab?: string }) {
  const { units, refresh } = useStore();
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    Promise.resolve(refresh()).finally(() => setLoaded(true));
  }, [refresh]);

  const open = units.find((p) => p.id === openId);
  if (openId && open) return <UnitPage key={open.id} unit={open} tab={tab === "media" ? "media" : "facts"} onSaved={refresh} />;
  if (openId && !loaded) return <Spinner label="Opening the unit" />;

  const groups = new Map<string, Property[]>();
  for (const p of units) groups.set(p.group_name, [...(groups.get(p.group_name) ?? []), p]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[720px] pb-10">
        <header className="px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-2 lg:pt-6">
          <h1 className="text-[26px] font-bold tracking-[-0.02em] lg:text-[22px]">Units</h1>
          <p className="mt-1 text-[14px] text-muted">What the AI knows about each unit, and the photos and videos you send booked guests.</p>
        </header>
        {!units.length && !loaded && <Spinner label="Loading units" />}
        {[...groups.entries()].map(([group, list]) => (
          <section key={group || "_single"} className="mt-4">
            <h2 className="px-4 pb-1.5 text-[12.5px] font-medium text-muted">
              {group ? `${group}: ${list.length} units, the AI knows all of them` : "Other units"}
            </h2>
            <ul className="mx-4 overflow-hidden rounded-card border border-line">
              {list.map((p) => {
                const filled = FIELDS.filter((f) => f.key !== "name" && String(p[f.key] ?? "").trim()).length;
                return (
                  <li key={p.id} className="border-b border-line last:border-b-0">
                    <a href={`#/units/${p.id}`} className="flex items-center gap-3 px-4 py-3.5 hover:bg-linen/70">
                      <i className={`block h-2.5 w-2.5 shrink-0 rounded-[3px] ${unitBg(units, p.id)}`} aria-hidden />
                      <div className="min-w-0 flex-1">
                        <div className="text-[15px] font-semibold">{p.name}</div>
                        <div className="text-[12.5px] text-muted">
                          {filled === 0 ? "Nothing filled in yet" : `${filled} of ${FIELDS.length - 1} details filled in`}
                          {p.calendar_unit_id ? ", calendar connected" : ""}
                        </div>
                      </div>
                      <Icon name="next" className="h-5 w-5 text-muted rtl:rotate-180" />
                    </a>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        <AddProperty onAdded={refresh} />
      </div>
    </div>
  );
}

function AddProperty({ onAdded }: { onAdded: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2 px-4 pt-6">
      <Field label="Add a unit">
        <div className="flex gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="Name" />
          <Button
            kind="quiet"
            disabled={!name.trim()}
            onClick={async () => {
              try {
                await api("/properties", { body: { name } });
                setName("");
                onAdded();
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Add
          </Button>
        </div>
      </Field>
      <ErrorNote text={error} />
    </div>
  );
}

function UnitPage({ unit, tab, onSaved }: { unit: Property; tab: "facts" | "media"; onSaved: () => void }) {
  const { units } = useStore();
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[720px] px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-10 lg:pt-6">
        <a href="#/units" className="inline-flex items-center gap-1 text-[13px] font-semibold text-indigo">
          <Icon name="back" className="h-4 w-4 rtl:rotate-180" strokeWidth={2.2} />
          All units
        </a>
        <div className="mt-2 flex items-center gap-2.5">
          <i className={`block h-3 w-3 rounded-[4px] ${unitBg(units, unit.id)}`} aria-hidden />
          <h1 className="text-[24px] font-bold tracking-[-0.02em]">{unit.name}</h1>
        </div>
        {unit.group_name && <p className="mt-0.5 text-sm text-muted">Part of {unit.group_name}</p>}
        <div className="mt-4 flex gap-1 border-b border-line" role="tablist" aria-label="Unit">
          {(
            [
              ["facts", "What the AI knows", `#/units/${unit.id}`],
              ["media", "Photos and videos", `#/units/${unit.id}/media`],
            ] as const
          ).map(([key, label, href]) => (
            <a
              key={key}
              href={href}
              role="tab"
              aria-selected={tab === key}
              className={`-mb-px border-b-2 px-3 py-2.5 text-[14px] font-semibold ${tab === key ? "border-indigo text-ink" : "border-transparent text-muted hover:text-ink"}`}
            >
              {label}
            </a>
          ))}
        </div>
        {tab === "facts" ? <PropertyForm property={unit} onSaved={onSaved} /> : <MediaLibrary unit={unit} />}
      </div>
    </div>
  );
}

function PropertyForm({ property, onSaved }: { property: Property; onSaved: () => void }) {
  const [form, setForm] = useState<Property>(property);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);

  async function save() {
    setState("saving");
    setError(null);
    try {
      const body = Object.fromEntries(FIELDS.map((f) => [f.key, form[f.key] ?? ""]));
      await api(`/properties/${property.id}`, { method: "PATCH", body });
      setState("saved");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setState("idle");
    }
  }

  return (
    <div className="mt-5 space-y-4">
      {FIELDS.map((f) => (
        <Field key={f.key} label={f.label} hint={f.hint}>
          {f.long ? (
            <textarea dir="auto" rows={f.tall ? 10 : 3} value={form[f.key] ?? ""} onChange={(e) => { setForm({ ...form, [f.key]: e.target.value }); setState("idle"); }} className={`${inputCls} resize-y`} />
          ) : (
            <div className="flex gap-2">
              <input
                dir="auto"
                type={f.secret && !reveal ? "password" : "text"}
                value={form[f.key] ?? ""}
                onChange={(e) => { setForm({ ...form, [f.key]: e.target.value }); setState("idle"); }}
                className={inputCls}
              />
              {f.secret && (
                <Button kind="quiet" onClick={() => setReveal((v) => !v)} className="shrink-0">{reveal ? "Hide" : "Show"}</Button>
              )}
            </div>
          )}
        </Field>
      ))}
      <ErrorNote text={error} />
      <Button onClick={save} disabled={state === "saving"} className="w-full">
        {state === "saving" ? "Saving" : state === "saved" ? "Saved" : "Save unit"}
      </Button>
    </div>
  );
}

// ─── Photos and videos ──────────────────────────────────────────────────────

interface Upload {
  key: string;
  name: string;
  progress: number;
  error: string | null;
}

function MediaLibrary({ unit }: { unit: Property }) {
  const [items, setItems] = useState<MediaItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null); // null = every folder
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [open, setOpen] = useState<MediaItem | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ media: MediaItem[] }>(`/media?property_id=${encodeURIComponent(unit.id)}`);
      setItems(r.media);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [unit.id]);
  useEffect(() => {
    load();
  }, [load]);

  const names = [...new Set([...(items ?? []).map((m) => m.folder).filter(Boolean), ...(folder && !items?.some((m) => m.folder === folder) ? [folder] : [])])].sort();
  const shown = (items ?? []).filter((m) => folder === null || m.folder === folder);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const target = folder ?? "";
    for (const file of Array.from(files)) {
      const key = `${file.name}-${file.size}-${Date.now()}`;
      setUploads((u) => [...u, { key, name: file.name, progress: 0, error: null }]);
      try {
        await uploadMedia(file, unit.id, target, (p) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, progress: p } : x))));
        setUploads((u) => u.filter((x) => x.key !== key));
        await load();
      } catch (e) {
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: (e as Error).message } : x)));
      }
    }
    if (input.current) input.current.value = "";
  }

  return (
    <div className="mt-4">
      <p className="text-[13.5px] text-muted">
        Folders of photos and videos for {unit.name}, like the entrance, parking or how the shower works. In a chat with a booked guest, tap the paperclip to send one as a link.
      </p>

      <div className="no-scrollbar mt-4 flex items-center gap-1.5 overflow-x-auto" role="group" aria-label="Folders">
        <button onClick={() => setFolder(null)} aria-pressed={folder === null} className={`shrink-0 rounded-full px-3 py-1.5 text-[12.5px] ${folder === null ? "bg-ink text-paper" : "bg-linen text-ink-soft"}`}>
          All
        </button>
        {names.map((f) => (
          <button key={f} onClick={() => setFolder(f)} aria-pressed={folder === f} className={`flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[12.5px] ${folder === f ? "bg-ink text-paper" : "bg-linen text-ink-soft"}`}>
            <Icon name="folder" className="h-3.5 w-3.5" />
            {f}
          </button>
        ))}
        {newFolder === null ? (
          <button onClick={() => setNewFolder("")} className="flex shrink-0 items-center gap-1 rounded-full border border-dashed border-line-strong px-3 py-1.5 text-[12.5px] text-muted hover:text-ink">
            <Icon name="plus" className="h-3.5 w-3.5" />
            New folder
          </button>
        ) : (
          <form
            className="flex shrink-0 items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              const name = newFolder.trim().slice(0, 40);
              if (name) setFolder(name);
              setNewFolder(null);
            }}
          >
            <input autoFocus dir="auto" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} placeholder="Folder name" className="w-36 rounded-full border border-line-strong px-3 py-1 text-[13px] focus:border-indigo focus:outline-none" aria-label="Folder name" />
            <button type="submit" className="rounded-full bg-indigo px-3 py-1 text-[12.5px] font-semibold text-paper">Add</button>
          </form>
        )}
      </div>

      <div className="mt-4 flex items-center gap-3">
        <Button onClick={() => input.current?.click()}>
          <Icon name="upload" className="h-4 w-4" />
          Add photos or videos{folder ? ` to ${folder}` : ""}
        </Button>
        <input ref={input} type="file" accept="image/*,video/*,.heic,.heif,.mov" multiple className="hidden" onChange={(e) => upload(e.target.files)} aria-label="Choose photos or videos" />
        <span className="text-[12px] text-muted">Up to 500 MB each</span>
      </div>

      {uploads.length > 0 && (
        <ul className="mt-3 space-y-2" aria-label="Uploading">
          {uploads.map((u) => (
            <li key={u.key} className="rounded-control border border-line px-3 py-2 text-[13px]">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{u.name}</span>
                {u.error ? (
                  <button className="text-muted" onClick={() => setUploads((x) => x.filter((y) => y.key !== u.key))} aria-label="Dismiss">
                    <Icon name="close" className="h-4 w-4" />
                  </button>
                ) : (
                  <span className="text-muted">{Math.round(u.progress * 100)}%</span>
                )}
              </div>
              {u.error ? (
                <p className="mt-1 text-stop" role="alert">{u.error}</p>
              ) : (
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-linen" role="progressbar" aria-valuenow={Math.round(u.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`Uploading ${u.name}`}>
                  <div className="h-full rounded-full bg-indigo transition-[width]" style={{ width: `${Math.max(4, u.progress * 100)}%` }} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4"><ErrorNote text={error} /></div>
      {!items && !error && <Spinner label="Loading photos and videos" />}
      {items && shown.length === 0 && uploads.length === 0 && (
        <Empty title={folder ? `Nothing in ${folder} yet.` : "No photos or videos yet."}>Add the ones guests ask about most: the entrance, parking, the keys.</Empty>
      )}
      {items && shown.length > 0 && (
        <div className="mt-4 space-y-5">
          {(folder === null ? folders(shown) : [[folder, shown] as [string, MediaItem[]]]).map(([f, list]) => (
            <section key={f || "_"}>
              {folder === null && (
                <h3 className="mb-2 flex items-center gap-1.5 text-[12.5px] font-medium text-muted">
                  <Icon name="folder" className="h-4 w-4" />
                  {f || "No folder"}
                </h3>
              )}
              <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {list.map((m) => (
                  <li key={m.id}>
                    <button onClick={() => setOpen(m)} className="block w-full overflow-hidden rounded-control border border-line text-start hover:border-indigo">
                      <Thumb m={m} />
                      <span className="block truncate px-2 py-1.5 text-[12.5px]">{m.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {open && <MediaSheet m={open} folders={names} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); load(); }} />}
    </div>
  );
}

function MediaSheet({ m, folders: folderNames, onClose, onChanged }: { m: MediaItem; folders: string[]; onClose: () => void; onChanged: () => void }) {
  const [name, setName] = useState(m.name);
  const [folder, setFolder] = useState(m.folder);
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const link = `${window.location.origin}${m.url}`;
  return (
    <Sheet title={m.name} onClose={onClose} wide>
      <div className="overflow-hidden rounded-control bg-ink">
        {m.kind === "image" ? (
          <img src={m.file} alt={m.name} className="mx-auto max-h-[46dvh] w-auto object-contain" />
        ) : (
          <video src={m.file} controls playsInline preload="metadata" className="mx-auto max-h-[46dvh] w-full" />
        )}
      </div>
      <div className="mt-3 flex items-center gap-2 rounded-control bg-linen px-3 py-2">
        <Icon name="link" className="h-4 w-4 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate text-[13px] text-ink-soft" dir="ltr">{link}</span>
        <button
          className="shrink-0 text-[13px] font-semibold text-indigo"
          onClick={async () => {
            await navigator.clipboard?.writeText(link).catch(() => {});
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Name guests see">
          <input dir="auto" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
        </Field>
        <Field label="Folder">
          <input dir="auto" list="media-folders" value={folder} onChange={(e) => setFolder(e.target.value)} className={inputCls} placeholder="No folder" />
          <datalist id="media-folders">
            {folderNames.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
        </Field>
      </div>
      <div className="mt-3"><ErrorNote text={error} /></div>
      <div className="mt-4 flex gap-2">
        {confirm ? (
          <Button
            kind="danger"
            className="flex-1"
            onClick={async () => {
              try {
                await api(`/media/${m.id}`, { method: "DELETE" });
                onChanged();
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Delete for good (old links stop working)
          </Button>
        ) : (
          <Button kind="danger" onClick={() => setConfirm(true)}>
            <Icon name="trash" className="h-4 w-4" />
            Delete
          </Button>
        )}
        {!confirm && (
          <Button
            className="flex-1"
            disabled={name.trim() === m.name && folder.trim() === m.folder}
            onClick={async () => {
              try {
                await api(`/media/${m.id}`, { method: "PATCH", body: { name, folder } });
                onChanged();
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Save
          </Button>
        )}
      </div>
    </Sheet>
  );
}
