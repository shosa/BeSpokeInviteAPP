"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Bell, BookOpen, Camera, ExternalLink, FileSpreadsheet, FileText, Globe, Mail, PenLine, Search, Send, User, X } from "lucide-react";
import { EVENT_TYPES } from "@inviteme/shared";
import { useLang } from "@/lib/lang";
import { fmtEuro } from "./format";
import { CrmFields, type Crm } from "./CrmFields";
import type { Go } from "./types";
import { useCrumbs } from "./crumbs";
import { askConfirm } from "./dialog";

// CRM, Eventi: ogni evento raccoglie il cliente, i suoi contatti e quello che ha comprato per l'occasione (invito,
// Save the date, planner, album). Elenco con viste salvate e filtri; un clic apre la scheda (/admin/eventi/<chiave>).

type State = "on" | "work" | "todo" | "off";
type Stage = "todo" | "prep" | "live" | "active" | "done";
type P = "invitation" | "savethedate" | "planner" | "album";
export type EventRow = {
  key: string; title: string; type: string; date: string | null; venue: string;
  customer: { id: string; name: string; email: string; phone: string; source: string; tags: string[]; pro?: boolean };
  products: Record<P, State>; stage: Stage; spentCents: number; discountCodes: string[]; createdAt: string; pendingSince: string | null;
  lastActivity: string | null; rsvps: number; people: number; idleSince: string | null;
};
export type View = "all" | "next60" | "pending" | "noalbum" | "done" | "soon-noalbum" | "done-week" | "idle";

const DAY = 86_400_000;
const todayIso = () => new Date().toISOString().slice(0, 10);
const plus = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const VIEWS: { id: View; it: string; en: string; test: (e: EventRow) => boolean; extra?: boolean }[] = [
  { id: "all", it: "Tutti", en: "All", test: () => true },
  { id: "next60", it: "Prossimi 60 giorni", en: "Next 60 days", test: (e) => Boolean(e.date && e.date >= todayIso() && e.date <= plus(60)) },
  { id: "pending", it: "Acquisto non attivato", en: "Purchase not activated", test: (e) => Object.values(e.products).includes("todo") },
  { id: "noalbum", it: "Senza album", en: "Without album", test: (e) => e.products.album !== "on" && e.stage !== "done" },
  { id: "done", it: "Conclusi (follow-up)", en: "Past (follow-up)", test: (e) => e.stage === "done" },
  { id: "soon-noalbum", it: "Entro 30 giorni senza album", en: "Within 30 days, no album", test: (e) => Boolean(e.date && e.date >= todayIso() && e.date <= plus(30) && e.products.album !== "on"), extra: true },
  { id: "done-week", it: "Conclusi questa settimana", en: "Ended this week", test: (e) => Boolean(e.date && e.date < todayIso() && e.date >= plus(-7)), extra: true },
  { id: "idle", it: "Fermi nel builder", en: "Idle in the builder", test: (e) => Boolean(e.idleSince && Date.now() - +new Date(e.idleSince) > 14 * DAY), extra: true },
];
const PRODUCTS: { id: P; it: string; en: string; short: string }[] = [
  { id: "invitation", it: "Invito", en: "Invitation", short: "Invito" },
  { id: "savethedate", it: "Save the date", en: "Save the date", short: "StD" },
  { id: "planner", it: "Planner", en: "Planner", short: "Planner" },
  { id: "album", it: "Album", en: "Album", short: "Album" },
];
export const STAGE: Record<Stage, { it: string; en: string }> = {
  todo: { it: "Acquisto da attivare", en: "Purchase to activate" },
  prep: { it: "In preparazione", en: "In preparation" },
  live: { it: "Invito online", en: "Invitation live" },
  active: { it: "In uso", en: "In use" },
  done: { it: "Concluso · follow-up", en: "Ended · follow-up" },
};
const STATE: Record<State, { it: string; en: string }> = { on: { it: "attivo", en: "active" }, work: { it: "in preparazione", en: "in preparation" }, todo: { it: "da attivare", en: "to activate" }, off: { it: "non acquistato", en: "not purchased" } };
const typeName = (id: string, en: boolean) => { const x = EVENT_TYPES.find((e) => e.id === id); return x ? (en ? x.labelEn : x.label) : en ? "Event" : "Evento"; };
const locale = (en: boolean) => (en ? "en-GB" : "it-IT");
const dayLabel = (iso: string, en: boolean, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) => new Date(`${iso}T12:00:00`).toLocaleDateString(locale(en), opts);
function relDays(date: string, en: boolean): string {
  const d = Math.round((+new Date(`${date}T12:00:00`) - Date.now()) / DAY);
  if (d === 0) return en ? "today" : "oggi";
  if (d > 0) return en ? `in ${d} day${d === 1 ? "" : "s"}` : `tra ${d} giorn${d === 1 ? "o" : "i"}`;
  return en ? `ended ${-d} day${d === -1 ? "" : "s"} ago` : `concluso ${-d} giorn${d === -1 ? "o" : "i"} fa`;
}
export const initials = (s: string) => s.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join("") || "?";

export function ProductChips({ p, en }: { p: Record<P, State>; en: boolean }) {
  return (
    <span className="ev-prods">
      {PRODUCTS.map((x) => <span key={x.id} className={`ev-prod is-${p[x.id]}`} title={`${en ? x.en : x.it}: ${en ? STATE[p[x.id]].en : STATE[p[x.id]].it}`}>{x.short}</span>)}
    </span>
  );
}
export const StageDot = ({ s, en }: { s: Stage; en: boolean }) => <span className={`ev-stage is-${s}`}>{en ? STAGE[s].en : STAGE[s].it}</span>;

export function AdminEvents({ go, openKey, onOpen, initialView }: { go: Go; openKey?: string; onOpen: (key: string | undefined) => void; initialView?: View }) {
  const en = useLang() === "en";
  const t = (it: string, eng: string) => (en ? eng : it);
  const [data, setData] = useState<{ events: EventRow[]; sources: string[]; tags: string[] } | null>(null);
  const [view, setView] = useState<View>(initialView ?? "all");
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [year, setYear] = useState("");
  const [has, setHas] = useState<"" | P>("");
  const [source, setSource] = useState("");
  const [tag, setTag] = useState("");
  const [sort, setSort] = useState<"date" | "created" | "spent">("date");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const load = () => fetch("/api/admin/events").then((r) => (r.ok ? r.json() : null)).then((d) => setData(d ?? { events: [], sources: [], tags: [] })).catch(() => setData({ events: [], sources: [], tags: [] }));
  useEffect(() => { if (!openKey) void load(); }, [openKey]);
  useEffect(() => { if (initialView) setView(initialView); }, [initialView]);
  useEffect(() => setPage(0), [view, q, type, year, has, source, tag, sort]);

  const all = data?.events ?? [];
  const base = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((e) => {
      if (type && e.type !== type) return false;
      if (year && !(e.date ?? "").startsWith(year)) return false;
      if (has && e.products[has] === "off") return false;
      if (source && (e.customer.source || "—") !== source) return false;
      if (tag && !e.customer.tags.includes(tag)) return false;
      if (needle && ![e.title, e.venue, e.customer.name, e.customer.email, e.customer.phone, e.customer.source, ...e.customer.tags, ...e.discountCodes].join(" ").toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [all, q, type, year, has, source, tag]);
  const viewDef = VIEWS.find((v) => v.id === view) ?? VIEWS[0];
  const list = useMemo(() => {
    const out = base.filter(viewDef.test);
    const t0 = todayIso();
    return out.sort((a, b) => {
      if (sort === "created") return b.createdAt.localeCompare(a.createdAt);
      if (sort === "spent") return b.spentCents - a.spentCents;
      // Per data: prima i prossimi (dal più vicino), poi i conclusi (dal più recente), poi quelli senza data.
      const ka = a.date ? (a.date >= t0 ? `0${a.date}` : `1${String(99999999 - Number(a.date.replace(/-/g, "")))}`) : "2";
      const kb = b.date ? (b.date >= t0 ? `0${b.date}` : `1${String(99999999 - Number(b.date.replace(/-/g, "")))}`) : "2";
      return ka.localeCompare(kb) || b.createdAt.localeCompare(a.createdAt);
    });
  }, [base, viewDef, sort]);

  if (openKey) return <EventPage eventKey={openKey} go={go} onBack={() => onOpen(undefined)} />;

  const years = [...new Set(all.map((e) => e.date?.slice(0, 4)).filter(Boolean) as string[])].sort();
  const types = [...new Set(all.map((e) => e.type))];
  const PAGE = 50;
  const shown = list.slice(page * PAGE, page * PAGE + PAGE);
  const allSel = shown.length > 0 && shown.every((e) => sel.has(e.key));
  const anyFilter = Boolean(q || type || year || has || source || tag);

  async function exportAs(format: "xlsx" | "pdf") {
    const keys = sel.size ? list.filter((e) => sel.has(e.key)).map((e) => e.key) : list.map((e) => e.key);
    if (!keys.length) return toast.error(t("Nessun evento da esportare", "No events to export"));
    setBusy(true);
    try {
      const res = await fetch("/api/admin/events/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ format, keys, title: `${t("Eventi", "Events")} · ${t(viewDef.it, viewDef.en)}` }) });
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `eventi-${todayIso()}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch {
      toast.error(t("Esportazione non riuscita", "Export failed"));
    }
    setBusy(false);
  }

  const visibleViews = VIEWS.filter((v) => !v.extra || v.id === view);
  return (
    <div className="dt-page ev">
      <div className="ev-views" role="tablist" aria-label={t("Viste salvate", "Saved views")}>
        {visibleViews.map((v) => (
          <button key={v.id} type="button" role="tab" aria-selected={view === v.id} className={view === v.id ? "is-on" : ""} onClick={() => setView(v.id)}>
            {t(v.it, v.en)} <i>{base.filter(v.test).length}</i>
            {v.extra && <span className="ev-view-x" role="button" aria-label={t("Chiudi vista", "Close view")} onClick={(e) => { e.stopPropagation(); setView("all"); }}><X size={12} aria-hidden="true" /></span>}
          </button>
        ))}
      </div>

      <div className="ev-filters">
        <label className="dt-search ev-search"><Search size={14} aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Cerca nomi, email, telefono, luogo…", "Search names, email, phone, place…")} aria-label={t("Cerca eventi", "Search events")} /></label>
        <Filter label={t("Tipo", "Type")} value={type} onChange={setType} options={types.map((x) => [x, typeName(x, en)])} />
        <Filter label={t("Data evento", "Event date")} value={year} onChange={setYear} options={years.map((y) => [y, y])} />
        <Filter label={t("Prodotto", "Product")} value={has} onChange={(v) => setHas(v as "" | P)} options={PRODUCTS.map((p) => [p.id, t(p.it, p.en)])} />
        <Filter label={t("Provenienza", "Source")} value={source} onChange={setSource} options={[...data?.sources.map((s) => [s, s] as [string, string]) ?? [], ["—", t("Non indicata", "Not set")]]} />
        <Filter label={t("Etichetta", "Tag")} value={tag} onChange={setTag} options={(data?.tags ?? []).map((s) => [s, s])} />
        {anyFilter && <button type="button" className="ev-clear" onClick={() => { setQ(""); setType(""); setYear(""); setHas(""); setSource(""); setTag(""); }}>{t("Azzera filtri", "Clear filters")}</button>}
        <label className="ev-sort">{t("Ordina per", "Sort by")}
          <select className="dt-select" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="date">{t("data evento", "event date")}</option>
            <option value="created">{t("più recenti", "newest")}</option>
            <option value="spent">{t("speso", "spent")}</option>
          </select>
        </label>
      </div>

      <div className="dt-card">
        <div className="ev-countbar">
          <span>{data ? (sel.size ? t(`${sel.size} selezionati`, `${sel.size} selected`) : t(`${list.length} eventi`, `${list.length} events`)) : t("Caricamento…", "Loading…")}</span>
          {sel.size > 0 && <button type="button" className="dt-link" onClick={() => setSel(new Set())}>{t("Deseleziona", "Clear selection")}</button>}
          <span className="ev-export">
            <span className="dt-muted">{sel.size ? t("Esporta i selezionati", "Export selected") : t("Esporta l'elenco", "Export list")}</span>
            <button type="button" className="dt-btn" disabled={busy || !list.length} onClick={() => exportAs("xlsx")}><FileSpreadsheet size={14} aria-hidden="true" />Excel</button>
            <button type="button" className="dt-btn" disabled={busy || !list.length} onClick={() => exportAs("pdf")}><FileText size={14} aria-hidden="true" />PDF</button>
          </span>
        </div>
        {data && list.length === 0 ? <p className="dt-empty">{t("Nessun evento con questi filtri.", "No events match these filters.")}</p> : data && (
          <div className="ev-scroll">
            <table className="dt-table ev-table">
              <thead>
                <tr>
                  <th className="c-sel"><input type="checkbox" checked={allSel} aria-label={t("Scegli tutti", "Select all")} onChange={() => setSel((s) => { const n = new Set(s); for (const e of shown) { if (allSel) n.delete(e.key); else n.add(e.key); } return n; })} /></th>
                  <th className="c-ev">{t("Evento", "Event")}</th>
                  <th className="c-date">{t("Data", "Date")}</th>
                  <th className="c-who hide-sm">{t("Cliente e contatti", "Customer and contacts")}</th>
                  <th className="c-prods">{t("Prodotti", "Products")}</th>
                  <th className="c-stage hide-sm">{t("Fase", "Stage")}</th>
                  <th className="c-src hide-md">{t("Provenienza", "Source")}</th>
                  <th className="c-num hide-md">{t("Speso", "Spent")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => (
                  <tr key={e.key} tabIndex={0} className={sel.has(e.key) ? "is-on" : ""} onClick={() => onOpen(e.key)} onKeyDown={(k) => { if (k.key === "Enter") onOpen(e.key); }}>
                    <td className="c-sel" onClick={(x) => x.stopPropagation()}><input type="checkbox" checked={sel.has(e.key)} aria-label={t("Scegli evento", "Select event")} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(e.key)) n.delete(e.key); else n.add(e.key); return n; })} /></td>
                    <td className="c-ev"><b>{e.title || (e.stage === "todo" ? t("Acquisto da attivare", "Purchase to activate") : t("Senza titolo", "Untitled"))}</b><small>{[typeName(e.type, en), e.venue].filter(Boolean).join(" · ")}</small></td>
                    <td className="c-date">{e.date ? <><b>{dayLabel(e.date, en)}</b><small>{relDays(e.date, en)}</small></> : <span className="dt-muted">—</span>}</td>
                    <td className="c-who hide-sm"><b>{e.customer.name || e.customer.email}{e.customer.pro && <em className="dt-pro" title="Studio Pro (wedding planner)">PRO</em>}</b><small>{[e.customer.email, e.customer.phone].filter(Boolean).join(" · ")}</small></td>
                    <td className="c-prods"><ProductChips p={e.products} en={en} /></td>
                    <td className="c-stage hide-sm"><StageDot s={e.stage} en={en} /></td>
                    <td className="c-src hide-md">{e.customer.source || <span className="dt-muted">—</span>}{e.customer.tags.length > 0 && <small>{e.customer.tags.join(" · ")}</small>}</td>
                    <td className="c-num hide-md">{e.spentCents ? fmtEuro(e.spentCents) : <span className="dt-muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="ev-foot">
        <span>{t("Prodotti:", "Products:")} <i className="ev-key is-on" /> {t("pubblicato o in uso", "live or in use")} · <i className="ev-key is-work" /> {t("in preparazione", "in preparation")} · <i className="ev-key is-todo" /> {t("da attivare", "to activate")} · <i className="ev-key is-off" /> {t("non acquistato", "not purchased")}</span>
        {list.length > PAGE && (
          <span className="ev-pager">
            {page * PAGE + 1}–{Math.min(list.length, page * PAGE + PAGE)} {t("di", "of")} {list.length}
            <button type="button" className="dt-btn" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>←</button>
            <button type="button" className="dt-btn" disabled={(page + 1) * PAGE >= list.length} onClick={() => setPage((p) => p + 1)}>→</button>
          </span>
        )}
      </div>
    </div>
  );
}

// Filtro a tendina: tratteggiato quando è vuoto, pieno quando è attivo.
function Filter({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  const en = useLang() === "en";
  return (
    <label className={`ev-filter${value ? " is-on" : ""}`}>
      <span>{value ? `${label}: ${options.find((o) => o[0] === value)?.[1] ?? value}` : `+ ${label}`}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        <option value="">{en ? "All" : "Tutti"}</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

type Detail = {
  event: EventRow;
  typeLabel: string;
  customer: { id: string; email: string; name: string; role: string; createdAt: string } & Crm;
  derived: { names: string | null; place: string | null; languages: string[] };
  steps: { purchased: string | null; activated: string | null; online: string | null };
  invitation: { id: string; slug: string; theme: string; published: boolean; views: number; rsvps: number; yes: number; people: number; ai: number; aiLimit: number; live: boolean; lastEditAt: string | null; lastPublishedAt: string | null; languages: string[] } | null;
  saveTheDate: { id: string; slug: string; theme: string; published: boolean; views: number; lastPublishedAt: string | null; languages: string[] } | null;
  planner: { id: string; title: string; tasks: number; tasksDone: number; vendors: number; guests: number; budgetCents: number; linked: boolean } | null;
  album: { id: string; slug: string; photos: number; guests: number; limit: number; open: boolean } | null;
  pending: { id: string; product: P; createdAt: string; manual: boolean }[];
  orders: { id: string; createdAt: string; product: string; source: string; amountCents: number; discountCodes: string[]; used: boolean }[];
  timeline: { at: string; cat: "order" | "edit" | "guest" | "email" | "admin"; title: string; detail: string }[];
  next: { kind: "activate" | "album" | "access" | "review" | null; text: string } | null;
};
const LANG_NAME: Record<string, [string, string]> = { it: ["Italiano", "Italian"], en: ["Inglese", "English"], es: ["Spagnolo", "Spanish"], fr: ["Francese", "French"] };

// Scheda dell'evento a 360°: fasi, cliente e CRM, prodotti, cronologia e ordini.
function EventPage({ eventKey, go, onBack }: { eventKey: string; go: Go; onBack: () => void }) {
  const en = useLang() === "en";
  const t = (it: string, eng: string) => (en ? eng : it);
  const [d, setD] = useState<Detail | null | undefined>(undefined);
  const [cat, setCat] = useState<"all" | Detail["timeline"][number]["cat"]>("all");
  const [busy, setBusy] = useState(false);
  const load = () => fetch(`/api/admin/events/${encodeURIComponent(eventKey)}`).then((r) => (r.ok ? r.json() : null)).then(setD).catch(() => setD(null));
  useEffect(() => { void load(); }, [eventKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useCrumbs(d ? [
    { label: d.customer.name || d.customer.email, go: () => go("clienti", { userId: d.customer.id }) },
    { label: d.event.title || (d.event.stage === "todo" ? t("Acquisto da attivare", "Purchase to activate") : t("Senza titolo", "Untitled")) },
  ] : null);

  const back = <button type="button" className="dt-back" onClick={onBack}><ArrowLeft size={15} aria-hidden="true" />{t("Tutti gli eventi", "All events")}</button>;
  if (d === null) return <div className="dt-page">{back}<div className="dt-card"><p className="dt-empty">{t("Evento non trovato.", "Event not found.")}</p></div></div>;
  if (!d) return <div className="dt-page">{back}<p className="hint">{t("Caricamento…", "Loading…")}</p></div>;
  const e = d.event;
  const c = d.customer;

  async function remind(kind: "activate" | "album" | "access") {
    const label = kind === "access" ? t("il link di accesso", "the sign-in link") : kind === "album" ? t("il promemoria per l'album", "the album reminder") : t("il promemoria per attivare l'acquisto", "the reminder to activate the purchase");
    if (!(await askConfirm({ title: t("Mandare l'email?", "Send the email?"), message: t(`Mando a ${c.email} ${label}.`, `I'll send ${label} to ${c.email}.`), confirmLabel: t("Manda", "Send") }))) return;
    setBusy(true);
    const res = await fetch(`/api/admin/events/${encodeURIComponent(eventKey)}/remind`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind }) });
    const out = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) return toast.error(out.error ?? t("Email non inviata", "Email not sent"));
    toast.success(t("Email inviata", "Email sent"));
    void load();
  }

  const until = e.date ? Math.round((+new Date(`${e.date}T12:00:00`) - Date.now()) / DAY) : null;
  const stepAt = (x: string | null) => (x ? new Date(x).toLocaleDateString(locale(en), { day: "numeric", month: "short", year: "numeric" }) : null);
  const steps: { label: string; at: string | null; done: boolean }[] = [
    { label: t("Acquistato", "Purchased"), at: stepAt(d.steps.purchased), done: Boolean(d.steps.purchased) },
    { label: t("Attivato", "Activated"), at: stepAt(d.steps.activated), done: Boolean(d.steps.activated) },
    { label: d.invitation || !d.saveTheDate ? t("Invito online", "Invitation live") : t("Save the date online", "Save the date live"), at: stepAt(d.steps.online), done: Boolean(d.steps.online) },
    { label: t("Evento", "Event"), at: e.date ? dayLabel(e.date, en) : null, done: until !== null && until <= 0 },
    { label: "Follow-up", at: t("recensione, anniversario", "review, anniversary"), done: false },
  ];
  const current = steps.findIndex((s) => !s.done);
  const pendingOf = (p: P) => d.pending.find((x) => x.product === p);
  const CATS: [typeof cat, string, string][] = [["all", "Tutto", "All"], ["order", "Ordini", "Orders"], ["edit", "Modifiche", "Changes"], ["guest", "Ospiti", "Guests"], ["email", "Email", "Email"], ["admin", "Console", "Console"]];
  const items = d.timeline.filter((x) => cat === "all" || x.cat === cat);
  const PRODUCT: Record<string, [string, string]> = { invitation: ["Invito", "Invitation"], savethedate: ["Save the date", "Save the date"], planner: ["Planner", "Planner"], album: ["Album fotografico", "Photo album"], ai_credits: ["Ricarica BeSpoke AI", "BeSpoke AI top-up"] };
  const langs = d.derived.languages.map((l) => (LANG_NAME[l] ? t(LANG_NAME[l][0], LANG_NAME[l][1]) : l.toUpperCase())).join(", ");

  return (
    <div className="dt-page evp">
      <div className="evp-top">
        {back}
        <div className="evp-acts">
          <button type="button" className="dt-btn" disabled={busy} onClick={() => remind("access")}><Send size={14} aria-hidden="true" />{t("Link di accesso", "Sign-in link")}</button>
          <button type="button" className="dt-btn" onClick={() => go("clienti", { userId: c.id })}><User size={14} aria-hidden="true" />{t("Scheda cliente", "Customer")}</button>
          {d.invitation && <a className="dt-btn is-primary" href={`/admin/builder/${d.invitation.id}`}><PenLine size={14} aria-hidden="true" />{t("Apri nel builder", "Open in builder")}</a>}
        </div>
      </div>

      <section className="dt-card evp-head">
        <div className="evp-id">
          <span className="evp-kicker">{d.typeLabel}{e.stage === "todo" ? ` · ${t("acquisto da attivare", "purchase to activate")}` : ""}</span>
          <h2>{e.title || (e.stage === "todo" ? t("Acquisto da attivare", "Purchase to activate") : t("Senza titolo", "Untitled"))}</h2>
          <span className="evp-sub">{[e.date ? dayLabel(e.date, en, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : t("Data non ancora scelta", "Date not chosen yet"), e.venue].filter(Boolean).join(" · ")}</span>
        </div>
        <dl className="evp-stats">
          <div><dt>{until === null ? t("Data", "Date") : until >= 0 ? t("Mancano", "Days left") : t("Concluso da", "Ended")}</dt><dd>{until === null ? "—" : until >= 0 ? t(`${until} giorni`, `${until} days`) : t(`${-until} giorni`, `${-until} days`)}</dd></div>
          <div><dt>{t("Ospiti confermati", "Confirmed guests")}</dt><dd>{d.invitation ? `${d.invitation.people}` : "—"}<small>{d.invitation ? t(` · ${d.invitation.rsvps} risposte`, ` · ${d.invitation.rsvps} replies`) : ""}</small></dd></div>
          <div><dt>{t("Speso", "Spent")}</dt><dd>{fmtEuro(e.spentCents)}</dd></div>
        </dl>
        <ol className="evp-steps" aria-label={t("Fase dell'evento", "Event stage")}>
          {steps.map((s, i) => (
            <li key={i} className={s.done ? "is-done" : i === current ? "is-now" : ""} aria-current={i === current ? "step" : undefined}>
              <b>{i + 1} · {s.label}</b><small>{s.at ?? "—"}</small>
            </li>
          ))}
        </ol>
      </section>

      <div className="evp-grid">
        <div className="evp-col">
          <section className="dt-card">
            <h3 className="dt-h">{t("Chi è", "Who")}</h3>
            <div className="evp-who">
              <span className="dt-av is-big" aria-hidden="true">{initials(c.name || c.email)}</span>
              <div><b>{c.name || c.email}{c.role === "admin" && <em className="dt-role">Admin</em>}</b><small>{t(`Cliente dal ${new Date(c.createdAt).toLocaleDateString(locale(en), { day: "numeric", month: "short", year: "numeric" })}`, `Customer since ${new Date(c.createdAt).toLocaleDateString(locale(en), { day: "numeric", month: "short", year: "numeric" })}`)}</small></div>
            </div>
            <dl className="crm evp-facts">
              <div><dt>Email</dt><dd><a href={`mailto:${c.email}`}>{c.email}</a></dd></div>
              {d.derived.names && <div><dt>{t("Sull'invito", "On the invitation")}</dt><dd>{d.derived.names}</dd></div>}
              {d.derived.place && <div><dt>{t("Luogo", "Place")}</dt><dd>{d.derived.place}</dd></div>}
              {langs && <div><dt>{t("Lingue", "Languages")}</dt><dd>{langs}</dd></div>}
            </dl>
            <CrmFields key={c.id} userId={c.id} initial={c} show={["phone"]} />
          </section>

          <section className="dt-card">
            <h3 className="dt-h">{t("Provenienza ed etichette", "Source and tags")}</h3>
            <CrmFields key={`${c.id}-m`} userId={c.id} initial={c} show={["source", "tags"]} />
            <dl className="crm evp-facts">
              <div><dt>{t("Codice sconto", "Discount code")}</dt><dd>{e.discountCodes.length ? e.discountCodes.map((x) => <span key={x} className="crm-tag is-code">{x}</span>) : <span className="dt-muted">{t("Nessuno", "None")}</span>}</dd></div>
            </dl>
            {d.next && (
              <div className={`evp-next is-${d.next.kind ?? "info"}`}>
                <b>{t("Prossima azione", "Next action")}</b>
                <p>{d.next.text}</p>
                {(d.next.kind === "activate" || d.next.kind === "album" || d.next.kind === "access") && (
                  <button type="button" className="dt-btn is-primary" disabled={busy} onClick={() => remind(d.next!.kind as "activate" | "album" | "access")}><Bell size={14} aria-hidden="true" />{d.next.kind === "access" ? t("Manda il link", "Send the link") : t("Invia promemoria", "Send reminder")}</button>
                )}
              </div>
            )}
          </section>

          <section className="dt-card">
            <h3 className="dt-h">{t("Note interne", "Internal notes")}</h3>
            <CrmFields key={`${c.id}-n`} userId={c.id} initial={c} show={["notes"]} />
          </section>
        </div>

        <div className="evp-col">
          <section className="evp-prods">
            <ProdCard page title={t("Invito", "Invitation")} state={e.products.invitation} en={en} pending={pendingOf("invitation")}
              sub={d.invitation ? [t(`Template ${d.invitation.theme}`, `Template ${d.invitation.theme}`), d.invitation.languages.map((l) => l.toUpperCase()).join(" + ")].join(" · ") : undefined}
              stats={d.invitation ? [[t("Visite", "Views"), d.invitation.views], [t("Risposte", "Replies"), `${d.invitation.yes} / ${d.invitation.rsvps}`], ["BeSpoke AI", `${d.invitation.ai} / ${d.invitation.aiLimit}`]] : undefined}
              live={d.invitation?.live}>
              {d.invitation && <>
                <a href={`/admin/builder/${d.invitation.id}`}><PenLine size={13} aria-hidden="true" />{t("Builder", "Builder")}</a>
                {d.invitation.published && <a href={`/i/${d.invitation.slug}`} target="_blank" rel="noopener"><Globe size={13} aria-hidden="true" />{t("Pagina pubblica", "Public page")}</a>}
                <button type="button" onClick={() => go("inviti", { invitationId: d.invitation!.id })}><ExternalLink size={13} aria-hidden="true" />{t("Scheda e risposte", "Details and replies")}</button>
              </>}
            </ProdCard>
            <ProdCard page title="Save the date" state={e.products.savethedate} en={en} pending={pendingOf("savethedate")}
              sub={d.saveTheDate ? `Template ${d.saveTheDate.theme}` : undefined}
              stats={d.saveTheDate ? [[t("Visite", "Views"), d.saveTheDate.views], [t("Lingue", "Languages"), d.saveTheDate.languages.length]] : undefined}>
              {d.saveTheDate && <>
                <button type="button" onClick={() => go("savethedate", { invitationId: d.saveTheDate!.id })}><ExternalLink size={13} aria-hidden="true" />{t("Gestisci", "Manage")}</button>
                {d.saveTheDate.published && <a href={`/s/${d.saveTheDate.slug}`} target="_blank" rel="noopener"><Globe size={13} aria-hidden="true" />{t("Pagina pubblica", "Public page")}</a>}
              </>}
            </ProdCard>
            <ProdCard title="Planner" state={e.products.planner} en={en} pending={pendingOf("planner")}
              sub={d.planner ? (d.planner.linked ? t("Collegato all'invito", "Linked to the invitation") : d.planner.title) : undefined}
              progress={d.planner && d.planner.tasks ? d.planner.tasksDone / d.planner.tasks : undefined}
              stats={d.planner ? [[t("Attività", "Tasks"), `${d.planner.tasksDone} / ${d.planner.tasks}`], ["Budget", d.planner.budgetCents ? fmtEuro(d.planner.budgetCents) : "—"], [t("Fornitori", "Vendors"), d.planner.vendors]] : undefined}>
              {d.planner && <button type="button" onClick={() => go("planner", { plannerId: d.planner!.id })}><BookOpen size={13} aria-hidden="true" />{t("Apri il planner", "Open the planner")}</button>}
            </ProdCard>
            <ProdCard title={t("Album fotografico", "Photo album")} state={e.products.album} en={en} pending={pendingOf("album")}
              sub={d.album ? (d.album.limit ? t(`Tetto ${d.album.limit} foto`, `Limit ${d.album.limit} photos`) : t("Foto illimitate", "Unlimited photos")) + (d.album.open ? "" : t(" · caricamento chiuso", " · uploads closed")) : undefined}
              stats={d.album ? [[t("Foto", "Photos"), d.album.photos], [t("Ospiti", "Guests"), d.album.guests]] : undefined}>
              {d.album && <button type="button" onClick={() => go("album", { albumId: d.album!.id })}><Camera size={13} aria-hidden="true" />{t("Apri l'album", "Open the album")}</button>}
              {!d.album && pendingOf("album") && <button type="button" disabled={busy} onClick={() => remind("album")}><Mail size={13} aria-hidden="true" />{t("Ricorda via email", "Remind by email")}</button>}
            </ProdCard>
          </section>

          <section className="dt-card">
            <div className="evp-tl-head">
              <h3 className="dt-h">{t("Cronologia", "Timeline")}</h3>
              <div className="dt-chips">
                {CATS.map(([id, it, eng]) => <button key={id} type="button" className={cat === id ? "is-on" : ""} onClick={() => setCat(id)}>{t(it, eng)}</button>)}
              </div>
            </div>
            {items.length === 0 ? <p className="dt-empty">{t("Niente da mostrare.", "Nothing to show.")}</p> : (
              <ol className="evp-tl">
                {items.map((x, i) => (
                  <li key={i} className={`is-${x.cat}`}>
                    <time dateTime={x.at}>{new Date(x.at).toLocaleString(locale(en), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</time>
                    <i aria-hidden="true" />
                    <span><b>{x.title}</b>{x.detail && <span className="dt-muted"> · {x.detail}</span>}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="dt-card">
            <h3 className="dt-h">{t("Ordini", "Orders")} <i>{d.orders.length}</i></h3>
            {d.orders.length === 0 ? <p className="dt-empty">{t("Nessun ordine.", "No orders.")}</p> : (
              <div className="ev-scroll">
                <table className="dt-table evp-orders">
                  <thead><tr><th>{t("Ordine", "Order")}</th><th className="c-date">{t("Data", "Date")}</th><th>{t("Prodotto", "Product")}</th><th className="hide-sm">{t("Fonte", "Source")}</th><th className="c-num">{t("Importo", "Amount")}</th></tr></thead>
                  <tbody>
                    {d.orders.map((o) => (
                      <tr key={o.id} tabIndex={0} onClick={() => go("ordini", { orderId: o.id })} onKeyDown={(k) => { if (k.key === "Enter") go("ordini", { orderId: o.id }); }}>
                        <td><code>{o.id.length > 22 ? `${o.id.slice(0, 22)}…` : o.id}</code></td>
                        <td className="c-date">{new Date(o.createdAt).toLocaleDateString(locale(en), { day: "numeric", month: "short", year: "2-digit" })}</td>
                        <td><b>{PRODUCT[o.product] ? t(PRODUCT[o.product][0], PRODUCT[o.product][1]) : o.product}</b>{!o.used && o.product !== "ai_credits" && <small className="ev-todo-txt">{t("da attivare", "to activate")}</small>}</td>
                        <td className="hide-sm">{o.source === "console" ? t("Console", "Console") : o.source === "shopify" ? "Shopify" : o.source}{o.discountCodes.length ? <small>{o.discountCodes.join(", ")}</small> : null}</td>
                        <td className="c-num">{o.amountCents ? fmtEuro(o.amountCents) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function ProdCard({ title, state, en, sub, stats, progress, pending, live, page, children }: {
  title: string; state: State; en: boolean; page?: boolean; sub?: string; stats?: [string, string | number][]; progress?: number; pending?: { createdAt: string }; live?: boolean; children?: React.ReactNode;
}) {
  const label = state === "on" ? (page ? (en ? "Live" : "Online") : en ? "Active" : "Attivo") : state === "work" ? (en ? "In preparation" : "In preparazione") : state === "todo" ? (en ? "To activate" : "Da attivare") : en ? "Not purchased" : "Non acquistato";
  return (
    <article className={`evp-prod is-${state}`}>
      <div className="evp-prod-top"><b>{title}</b><span className={`ev-badge is-${state}`}>{label}</span>{live && <span className="dt-live">{en ? "editing now" : "nel builder ora"}</span>}</div>
      {sub ? <span className="evp-prod-sub">{sub}</span> : state === "todo" && pending ? <span className="evp-prod-sub">{en ? "Purchased on" : "Acquistato il"} {new Date(pending.createdAt).toLocaleDateString(en ? "en-GB" : "it-IT", { day: "numeric", month: "short", year: "numeric" })}</span> : state === "off" ? <span className="evp-prod-sub">{en ? "Not part of this event" : "Non fa parte di questo evento"}</span> : null}
      {progress !== undefined && <span className="dt-progress"><i style={{ width: `${Math.round(progress * 100)}%` }} /></span>}
      {stats && <dl className="evp-prod-stats">{stats.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      {children && <div className="evp-prod-links">{children}</div>}
    </article>
  );
}
