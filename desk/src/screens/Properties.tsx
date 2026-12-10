import { useEffect, useState } from "react";
import { api, type Property } from "../api";
import { Button, ErrorNote, Field, Spinner, inputCls } from "../components/ui";

type FieldKey = Exclude<keyof Property, "id" | "group_id" | "group_name">;
const FIELDS: { key: FieldKey; label: string; hint?: string; long?: boolean; tall?: boolean; secret?: boolean }[] = [
  { key: "name", label: "Name" },
  { key: "airbnb_title", label: "Airbnb listing title", hint: "Exactly as it appears in Airbnb emails, so messages find this property." },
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

export function Properties({ openId }: { openId?: string }) {
  const [list, setList] = useState<Property[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    api<{ properties: Property[] }>("/properties")
      .then((r) => setList(r.properties))
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    load();
  }, []);

  if (!list) return error ? <div className="p-4"><ErrorNote text={error} /></div> : <Spinner label="Loading properties" />;
  const open = list.find((p) => p.id === openId);
  if (open) return <PropertyForm key={open.id} property={open} onSaved={load} />;

  return (
    <>
      <header className="px-4 pt-5 pb-2">
        <h1 className="text-[28px] font-semibold leading-tight">Properties</h1>
        <p className="mt-1 text-[15px] text-muted">What the AI knows about each place when it writes a reply.</p>
      </header>
      {groupsOf(list).map(([group, units]) => (
        <section key={group || "_single"} className="mt-3">
          {group && <h2 className="px-4 pb-1.5 text-[13px] font-medium text-muted">{group}: {units.length} units, the AI knows all of them</h2>}
          <PropertyList list={units} />
        </section>
      ))}
      <AddProperty onAdded={load} />
    </>
  );
}

// Keeps the database order (grouped units first) and gathers units under their group name.
function groupsOf(list: Property[]): [string, Property[]][] {
  const out = new Map<string, Property[]>();
  for (const p of list) out.set(p.group_name, [...(out.get(p.group_name) ?? []), p]);
  return [...out.entries()];
}

function PropertyList({ list }: { list: Property[] }) {
  return (
      <ul className="divide-y divide-line border-y border-line bg-paper">
        {list.map((p) => {
          const filled = FIELDS.filter((f) => f.key !== "name" && String(p[f.key] ?? "").trim()).length;
          return (
            <li key={p.id}>
              <a href={`#/properties/${p.id}`} className="flex items-center gap-3 px-4 py-4 active:bg-linen">
                <div className="min-w-0 flex-1">
                  <div className="text-[16px] font-medium">{p.name}</div>
                  <div className="text-[13px] text-muted">
                    {filled === 0 ? "Nothing filled in yet" : `${filled} of ${FIELDS.length - 1} details filled in`}
                  </div>
                </div>
                <svg viewBox="0 0 24 24" className="h-5 w-5 text-muted" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
                  <path d="M9 5l7 7-7 7" />
                </svg>
              </a>
            </li>
          );
        })}
      </ul>
  );
}

function AddProperty({ onAdded }: { onAdded: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2 px-4 pt-6">
      <Field label="Add a property">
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

function PropertyForm({ property, onSaved }: { property: Property; onSaved: () => void }) {
  const [form, setForm] = useState<Property>(property);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);

  async function save() {
    setState("saving");
    setError(null);
    try {
      const { id, group_id: _g, group_name: _n, ...fields } = form;
      await api(`/properties/${id}`, { method: "PATCH", body: fields });
      setState("saved");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setState("idle");
    }
  }

  return (
    <div className="px-4 pt-4">
      <a href="#/properties" className="text-sm font-medium text-indigo">All properties</a>
      <h1 className="mt-2 text-[24px] font-semibold leading-tight">{property.name}</h1>
      {property.group_name && <p className="mt-0.5 text-sm text-muted">Part of {property.group_name}</p>}
      <div className="mt-5 space-y-4">
        {FIELDS.map((f) => (
          <Field key={f.key} label={f.label} hint={f.hint}>
            {f.long ? (
              <textarea dir="auto" rows={f.tall ? 10 : 3} value={form[f.key]} onChange={(e) => { setForm({ ...form, [f.key]: e.target.value }); setState("idle"); }} className={`${inputCls} resize-y`} />
            ) : (
              <div className="flex gap-2">
                <input
                  dir="auto"
                  type={f.secret && !reveal ? "password" : "text"}
                  value={form[f.key]}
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
          {state === "saving" ? "Saving" : state === "saved" ? "Saved" : "Save property"}
        </Button>
      </div>
    </div>
  );
}
