"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Camera, ArrowDown, ArrowLeft, ArrowUp, BookOpen, CalendarHeart, ExternalLink, Eye, Globe, ListChecks, Mail, PenLine, Search, Send, Ticket, Trash2, Zap, X, Sparkles, LayoutTemplate, UserCog, RotateCcw } from "lucide-react";
import { fmtDate, fmtShort } from "./format";
import { useLang } from "@/lib/lang";
import { CopyId } from "./CopyId";
import { CrmFields } from "./CrmFields";
import { askConfirm, askText } from "./dialog";
import { PackBadge } from "../ui/PackBadge";
import { useCrumbs } from "./crumbs";

type UserRow = { id: string; email: string; name: string; role: string; pro?: boolean; invitations: number; live: number; save_the_dates: number; planners: number; albums?: number; pending: number; last_order_at: string | null; created_at: string };
type Detail = {
  user: { id: string; email: string; name: string; role: string; pro?: boolean; created_at: string; phone: string; source: string; notes: string; tags: string[] };
  invitations: { id: string; slug: string; status: string; tier: string | null; edit_count: number; views: number; created_at: string; theme: string | null; title: string | null; event_date: string | null; rsvps: number; assistant_calls: number; assistant_limit: number; live: boolean; theme_changed_at?: string | null }[];
  planners: { id: string; title: string; event_date: string | null; invitation_id: string | null; created_at: string; tasks: number; tasks_done: number }[];
  pending: { id: string; created_at: string; product: string; plan?: string; manual: { reason: string } | null }[];
  orders: { id: string; created_at: string; status: string; kind: string; product: string; plan?: string; manual: { reason: string } | null; invitation_id: string | null; planner_id: string | null; album_id?: string | null }[];
  albums?: { id: string; slug: string; title: string; event_date: string | null; photo_limit: number; uploads_open: boolean; photos: number; guests: number }[];
};
type Product = "invitation" | "premium" | "basic" | "planner" | "savethedate" | "album";
const REASONS: { id: string; it: string; en: string }[] = [
  { id: "omaggio", it: "Omaggio", en: "Gift" },
  { id: "sostituzione", it: "Sostituzione", en: "Replacement" },
  { id: "prova", it: "Prova interna", en: "Internal test" },
  { id: "fuori-shopify", it: "Pagato fuori da Shopify", en: "Paid outside Shopify" },
];

// Clienti: tabella fitta con filtri, ricerca e ordinamento; un clic apre la scheda (indirizzo /admin/clienti/<id>).
type UFilter = "tutti" | "attivare" | "online" | "senza" | "admin";
type SortKey = "name" | "invitations" | "pending" | "last_order_at" | "created_at";
export function AdminUsers({ openId, onOpen, onOpenInvitations, onOpenStudio }: { openId?: string; onOpen: (id: string | undefined) => void; onOpenInvitations: (userId: string) => void; onOpenStudio?: (userId: string) => void }) {
  const en = useLang() === "en";
  const t = (it: string, eng: string) => (en ? eng : it);
  const [rows, setRows] = useState<UserRow[] | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<UFilter>("tutti");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "created_at", desc: true });

  const load = () => fetch("/api/admin/users").then((r) => (r.ok ? r.json() : [])).then(setRows).catch(() => setRows([]));
  useEffect(() => {
    load();
  }, []);

  const FILTERS: { id: UFilter; label: string; test: (u: UserRow) => boolean }[] = [
    { id: "tutti", label: t("Tutti", "All"), test: () => true },
    { id: "attivare", label: t("Da attivare", "To activate"), test: (u) => u.pending > 0 },
    { id: "online", label: t("Con invito online", "With a live invitation"), test: (u) => u.live > 0 },
    { id: "senza", label: t("Senza prodotti", "No products"), test: (u) => u.invitations + u.save_the_dates + u.planners + (u.albums ?? 0) + u.pending === 0 },
    { id: "admin", label: "Admin", test: (u) => u.role === "admin" },
  ];

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const f = FILTERS.find((x) => x.id === filter)!;
    const list = (rows ?? []).filter((u) => f.test(u) && (!q || `${u.name} ${u.email} ${u.id}`.toLowerCase().includes(q)));
    const val = (u: UserRow): string | number => (sort.key === "name" ? (u.name || u.email).toLowerCase() : sort.key === "invitations" ? u.invitations + u.save_the_dates + u.planners : sort.key === "pending" ? u.pending : (u[sort.key] ?? ""));
    return [...list].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * (sort.desc ? -1 : 1); });
  }, [rows, query, filter, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  if (openId) return <CustomerCard id={openId} onBack={() => { onOpen(undefined); load(); }} onOpenInvitations={onOpenInvitations} onOpenStudio={onOpenStudio} />;
  if (rows === null) return <p className="hint">{t("Caricamento…", "Loading…")}</p>;

  const Th = ({ k, children, className = "" }: { k: SortKey; children: React.ReactNode; className?: string }) => (
    <th className={className} aria-sort={sort.key === k ? (sort.desc ? "descending" : "ascending") : undefined}>
      <button type="button" className="dt-sort" onClick={() => setSort((s) => ({ key: k, desc: s.key === k ? !s.desc : k !== "name" }))}>
        {children}{sort.key === k && (sort.desc ? <ArrowDown size={12} aria-hidden="true" /> : <ArrowUp size={12} aria-hidden="true" />)}
      </button>
    </th>
  );

  return (
    <div className="dt-page">
      <div className="dt-bar">
        <div className="dt-chips" role="tablist" aria-label={t("Filtra clienti", "Filter customers")}>
          {FILTERS.map((f) => {
            const n = f.id === "tutti" ? rows.length : rows.filter(f.test).length;
            return (
              <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={filter === f.id ? "is-on" : ""} onClick={() => setFilter(f.id)}>
                {f.label}<i>{n}</i>
              </button>
            );
          })}
        </div>
        <div className="dt-tools">
          <label className="dt-search"><Search size={14} aria-hidden="true" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Cerca nome, email o ID…", "Search name, email or ID…")} aria-label={t("Cerca clienti", "Search customers")} /></label>
        </div>
      </div>

      <div className="dt-card">
        <div className="dt-count">{shown.length} {shown.length === 1 ? t("cliente", "customer") : t("clienti", "customers")}</div>
        {shown.length === 0 ? (
          <p className="dt-empty">{t("Nessun cliente trovato.", "No customers found.")}</p>
        ) : (
          <table className="dt-table dt-users">
            <thead>
              <tr>
                <Th k="name">{t("Cliente", "Customer")}</Th>
                <Th k="invitations" className="c-prods">{t("Prodotti", "Products")}</Th>
                <Th k="pending" className="c-num hide-sm">{t("Da attivare", "To activate")}</Th>
                <Th k="last_order_at" className="c-date hide-md">{t("Ultimo ordine", "Last order")}</Th>
                <Th k="created_at" className="c-date hide-sm">{t("Iscritto", "Joined")}</Th>
              </tr>
            </thead>
            <tbody>
              {shown.map((u) => (
                <tr key={u.id} onClick={() => onOpen(u.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") onOpen(u.id); }}>
                  <td className="c-who">
                    <div className="dt-whobox">
                      <span className="dt-av" aria-hidden="true">{initials(u.name || u.email)}</span>
                      <span className="dt-who"><b>{u.name || u.email}{u.role === "admin" && <em className="dt-role">Admin</em>}{u.pro && <em className="dt-pro" title="Studio Pro (wedding planner)">PRO</em>}</b>{u.name ? <small>{u.email}</small> : null}</span>
                    </div>
                  </td>
                  <td className="c-prods">
                    {u.invitations > 0 && <span className="dt-cnt" title={t("Inviti (online)", "Invitations (live)")}><Mail size={12} aria-hidden="true" />{u.invitations}{u.live > 0 && <span className="dt-live">{u.live}</span>}</span>}
                    {u.save_the_dates > 0 && <span className="dt-cnt" title="Save the date"><CalendarHeart size={12} aria-hidden="true" />{u.save_the_dates}</span>}
                    {u.planners > 0 && <span className="dt-cnt" title="Planner"><BookOpen size={12} aria-hidden="true" />{u.planners}</span>}
                    {(u.albums ?? 0) > 0 && <span className="dt-cnt" title={t("Album fotografici", "Photo albums")}><Camera size={12} aria-hidden="true" />{u.albums}</span>}
                    {u.invitations + u.save_the_dates + u.planners + (u.albums ?? 0) === 0 && <span className="dt-muted">–</span>}
                  </td>
                  <td className="c-num hide-sm">{u.pending > 0 ? <span className="dt-st is-draft">{u.pending}</span> : <span className="dt-muted">–</span>}</td>
                  <td className="c-date hide-md">{u.last_order_at ? fmtShort(u.last_order_at) : <span className="dt-muted">–</span>}</td>
                  <td className="c-date hide-sm">{fmtShort(u.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

const initials = (s: string) => s.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");

function CustomerCard({ id, onBack, onOpenInvitations, onOpenStudio }: { id: string; onBack: () => void; onOpenInvitations: (userId: string) => void; onOpenStudio?: (userId: string) => void }) {
  const en = useLang() === "en";
  const t = (it: string, eng: string) => (en ? eng : it);
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [product, setProduct] = useState<Product>("invitation");
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState("omaggio");
  const [notify, setNotify] = useState(true);
  // Pannello Azioni: tutto quello che si può fare sul cliente, dentro la scheda.
  const [acts, setActs] = useState<null | "acquisto" | "ai" | "template" | "account">(null);
  const [aiInv, setAiInv] = useState("");
  const [aiQty, setAiQty] = useState(20);

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/users/${id}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setErr((body as { error?: string }).error ?? t("Cliente non trovato", "Customer not found"));
    setD(body as Detail);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    void load();
  }, [load]);

  async function post(url: string, body?: unknown, method = "POST") {
    setBusy(true);
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const out = (await res.json().catch(() => ({}))) as { error?: string; added?: number; mailed?: boolean };
    setBusy(false);
    if (!res.ok) { toast.error(out.error ?? t("Operazione non riuscita", "Something went wrong")); return null; }
    return out;
  }

  async function grant() {
    const out = await post(`/api/admin/users/${id}/grant`, { product, qty, reason, notify });
    if (!out) return;
    toast.success(t(`Assegnati ${out.added} acquisti da attivare${out.mailed ? ", email inviata" : ""}.`, `${out.added} purchases assigned${out.mailed ? ", email sent" : ""}.`));
    void load();
  }
  async function sendLink() {
    if (await post(`/api/admin/users/${id}/access-link`)) toast.success(t("Link di accesso inviato.", "Sign-in link sent."));
  }
  async function removePending(orderId: string) {
    if (!(await askConfirm({ title: t("Togliere questo acquisto?", "Remove this purchase?"), message: t("Sparisce dagli acquisti da attivare del cliente.", "It disappears from the customer's purchases to activate."), confirmLabel: t("Togli", "Remove"), danger: true }))) return;
    if (await post(`/api/admin/pending/${encodeURIComponent(orderId)}`, undefined, "DELETE")) { toast.success(t("Acquisto tolto.", "Purchase removed.")); void load(); }
  }
  async function changeEmail() {
    const next = await askText({
      title: t("Cambia email", "Change email"), message: t("Il cliente entrerà con questo indirizzo e riceverà qui le email.", "The customer will sign in with this address and get emails here."),
      initial: d?.user.email ?? "", type: "email", inputMode: "email", confirmLabel: t("Salva", "Save"),
      validate: (x) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim()) ? null : t("Email non valida", "Invalid email")),
    });
    if (!next || next.trim().toLowerCase() === d?.user.email) return;
    if (await post(`/api/admin/users/${id}`, { email: next.trim() }, "PATCH")) { toast.success(t("Email aggiornata.", "Email updated.")); void load(); }
  }
  async function changeName() {
    const next = await askText({ title: t("Cambia nome", "Change name"), message: t("Il nome che vedi in console e nelle email.", "The name shown in the console and in emails."), initial: d?.user.name ?? "", confirmLabel: t("Salva", "Save") });
    if (next === null || next === undefined || next.trim() === (d?.user.name ?? "")) return;
    if (await post(`/api/admin/users/${id}`, { name: next.trim() }, "PATCH")) { toast.success(t("Nome aggiornato.", "Name updated.")); void load(); }
  }
  async function giftAi(invId: string) {
    const out = (await post(`/api/admin/invitations/${invId}`, { addAssistantBonus: aiQty }, "PATCH")) as { assistantBonus?: number } | null;
    if (out) { toast.success(t(`Regalate ${aiQty} richieste di BeSpoke AI.`, `${aiQty} BeSpoke AI requests gifted.`)); void load(); }
  }
  async function resetAi(invId: string) {
    if (!(await askConfirm({ title: t("Azzerare le richieste usate?", "Reset used requests?"), message: t("Il cliente riparte da zero con BeSpoke AI su questo invito.", "The customer starts again from zero with BeSpoke AI on this invitation."), confirmLabel: t("Azzera", "Reset") }))) return;
    if (await post(`/api/admin/invitations/${invId}`, { assistantCalls: 0 }, "PATCH")) { toast.success(t("Richieste azzerate.", "Requests reset.")); void load(); }
  }
  async function reopenTheme(invId: string) {
    if (!(await askConfirm({ title: t("Riaprire il cambio template?", "Reopen the template change?"), message: t("Il cliente potrà cambiare template ancora una volta.", "The customer will be able to change template once more."), confirmLabel: t("Riapri", "Reopen") }))) return;
    if (await post(`/api/admin/invitations/${invId}`, { reopenThemeChange: true }, "PATCH")) { toast.success(t("Cambio template di nuovo disponibile.", "Template change available again.")); void load(); }
  }
  function openActs(tab: NonNullable<typeof acts>) {
    setActs((cur) => (cur === tab ? null : tab));
    requestAnimationFrame(() => document.getElementById("cu2-actions")?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  }
  async function setRole(role: string) {
    if (await post(`/api/admin/users/${id}`, { role }, "PATCH")) { toast.success(t("Ruolo aggiornato.", "Role updated.")); void load(); }
  }

  useCrumbs(d ? [{ label: d.user.name || d.user.email }] : null);
  if (err) return <div className="dt-page"><button type="button" className="dt-back" onClick={onBack}><ArrowLeft size={15} aria-hidden="true" />{t("Clienti", "Customers")}</button><p className="form-error">{err}</p></div>;
  if (!d) return <p className="hint">{t("Caricamento…", "Loading…")}</p>;
  const u = d.user;
  const productName = (p: string, plan?: string) => (p === "planner" ? "Planner" : p === "savethedate" ? "Save the date" : p === "album" ? t("Album fotografico", "Photo album") : plan === "base" ? t("Invito base", "Basic invitation") : plan === "premium" ? t("Invito Premium", "Premium invitation") : t("Invito VIP", "VIP invitation"));
  const reasonName = (r?: string) => { const x = REASONS.find((y) => y.id === r); return x ? t(x.it, x.en) : ""; };
  const nInv = d.invitations.filter((i) => i.tier !== "save_the_date").length;
  const nStd = d.invitations.length - nInv;
  const PRODUCTS: [Product, string, string][] = [
    ["invitation", t("Invito VIP", "VIP invitation"), t("tutti i template, planner, Save the date e album", "all templates, planner, save the date and album")],
    ["premium", t("Invito Premium", "Premium invitation"), t("tutti i template, senza planner", "all templates, no planner")],
    ["basic", t("Invito base", "Basic invitation"), t("template base", "basic templates")],
    ["planner", "Planner", t("solo il planner", "planner only")],
    ["savethedate", "Save the date", t("solo il Save the date", "save the date only")],
    ["album", t("Album fotografico", "Photo album"), t("solo l'album, foto degli ospiti", "album only, guest photos")],
  ];

  return (
    <div className="dt-page cu2">
      <button type="button" className="dt-back" onClick={onBack}><ArrowLeft size={15} aria-hidden="true" />{t("Tutti i clienti", "All customers")}</button>

      <header className="dt-card cu2-head">
        <span className="dt-av is-big" aria-hidden="true">{initials(u.name || u.email)}</span>
        <div className="cu2-id">
          <h2>{u.name || u.email}{u.role === "admin" && <em className="dt-role">Admin</em>}{u.pro && <em className="dt-pro" title="Studio Pro (wedding planner)">PRO</em>}</h2>
          <p>{u.email} · {t(`cliente dal ${fmtShort(u.created_at)}`, `customer since ${fmtShort(u.created_at)}`)} · <CopyId value={u.id} keep={8} /></p>
        </div>
        <div className="cu2-acts">
          <button type="button" className="dt-btn" disabled={busy} onClick={sendLink}><Send size={14} aria-hidden="true" />{t("Link di accesso", "Sign-in link")}</button>
          <button type="button" className="dt-btn is-primary" aria-expanded={acts !== null} aria-controls="cu2-actions" onClick={() => (acts ? setActs(null) : openActs("acquisto"))}><Zap size={14} aria-hidden="true" />{t("Azioni", "Actions")}</button>
        </div>
        <dl className="cu2-stats">
          <div><dt>{t("Inviti", "Invitations")}</dt><dd>{nInv}</dd></div>
          <div><dt>Save the date</dt><dd>{nStd}</dd></div>
          <div><dt>Planner</dt><dd>{d.planners.length}</dd></div>
          <div className={d.pending.length ? "is-warn" : ""}><dt>{t("Da attivare", "To activate")}</dt><dd>{d.pending.length}</dd></div>
          <div><dt>{t("Ordini", "Orders")}</dt><dd>{d.orders.length}</dd></div>
        </dl>
      </header>

      {acts && (() => {
        const invs = d.invitations;
        const sel = invs.find((i) => i.id === aiInv) ?? invs[0];
        const tabs: [NonNullable<typeof acts>, string, React.ReactNode][] = [
          ["acquisto", t("Assegna acquisto", "Assign purchase"), <Ticket key="a" size={14} aria-hidden="true" />],
          ["ai", t("Crediti BeSpoke AI", "BeSpoke AI credits"), <Sparkles key="b" size={14} aria-hidden="true" />],
          ["template", t("Cambio template", "Template change"), <LayoutTemplate key="c" size={14} aria-hidden="true" />],
          ["account", t("Account", "Account"), <UserCog key="d" size={14} aria-hidden="true" />],
        ];
        const themeLabel = (x: string | null) => (x ? x.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase()) : "—");
        const invLabel = (i: Detail["invitations"][number]) => `${i.tier === "save_the_date" ? "Save the date" : t("Invito", "Invitation")} · ${i.title || t("Senza titolo", "Untitled")}`;
        return (
          <section id="cu2-actions" className="dt-card cu2-actpanel" aria-label={t("Azioni sul cliente", "Customer actions")}>
            <div className="cu2-act-head">
              <div className="cu2-act-tabs" role="tablist" aria-label={t("Azioni", "Actions")}>
                {tabs.map(([k, label, icon]) => <button key={k} type="button" role="tab" aria-selected={acts === k} className={acts === k ? "is-on" : ""} onClick={() => setActs(k)}>{icon}{label}</button>)}
              </div>
              <button type="button" className="dt-ico" aria-label={t("Chiudi", "Close")} title={t("Chiudi", "Close")} onClick={() => setActs(null)}><X size={15} aria-hidden="true" /></button>
            </div>

            {acts === "acquisto" && (
              <div className="cu2-grant">
                {u.pro ? (
                  <>
                    <p className="dt-note cu2-pro-hint">{t("Studio Pro: lavora a crediti, si gestiscono dalla sua scheda.", "Pro studio: works with credits, managed from its page.")}</p>
                    {onOpenStudio && <button type="button" className="dt-btn is-primary" onClick={() => onOpenStudio(u.id)}>{t("Apri lo studio", "Open the studio")}</button>}
                  </>
                ) : (<>
                  <div className="cu2-prod" role="radiogroup" aria-label={t("Prodotto", "Product")}>
                    {PRODUCTS.map(([v, label, hint]) => (
                      <button key={v} type="button" role="radio" aria-checked={product === v} className={product === v ? "is-on" : ""} onClick={() => setProduct(v)} title={hint}><b>{label}{v === "invitation" && <PackBadge items={t("Invito + planner + Save the date + album fotografico", "Invitation + planner + save the date + photo album")} />}</b><small>{hint}</small></button>
                    ))}
                  </div>
                  <div className="cu2-row">
                    <label>{t("Quantità", "Quantity")}<input className="dt-select" type="number" min={1} max={10} value={qty} onChange={(e) => setQty(Math.max(1, Math.min(10, Number(e.target.value) || 1)))} /></label>
                    <label>{t("Motivo", "Reason")}<select className="dt-select" value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map((r) => <option key={r.id} value={r.id}>{t(r.it, r.en)}</option>)}</select></label>
                  </div>
                  <label className="cu2-check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />{t("Manda l'email con il link per attivarlo", "Send the email with the link to activate it")}</label>
                  <button type="button" className="dt-btn is-primary" disabled={busy} onClick={grant}>{t("Assegna", "Assign")}</button>
                </>)}
              </div>
            )}

            {acts === "ai" && (invs.length === 0 ? <p className="dt-empty">{t("Il cliente non ha ancora inviti: i crediti si danno a un invito.", "The customer has no invitations yet: credits go to an invitation.")}</p> : sel && (
              <div className="cu2-act-body">
                <label className="cu2-field">{t("Invito", "Invitation")}
                  <select className="dt-select" value={sel.id} onChange={(e) => setAiInv(e.target.value)}>{invs.map((i) => <option key={i.id} value={i.id}>{invLabel(i)}</option>)}</select>
                </label>
                <p className="cu2-ai-use"><b>{sel.assistant_calls}</b> {t("di", "of")} <b>{sel.assistant_limit}</b> {t("richieste usate", "requests used")}<span className="cu2-ai-bar"><i style={{ width: `${Math.min(100, (sel.assistant_calls / Math.max(1, sel.assistant_limit)) * 100)}%` }} /></span></p>
                <div className="cu2-inline">
                  <label className="cu2-field">{t("Richieste da regalare", "Requests to gift")}<input className="dt-select" type="number" min={1} max={1000} value={aiQty} onChange={(e) => setAiQty(Math.max(1, Math.min(1000, Number(e.target.value) || 1)))} /></label>
                  <button type="button" className="dt-btn is-primary" disabled={busy} onClick={() => giftAi(sel.id)}><Sparkles size={14} aria-hidden="true" />{t("Regala", "Gift")}</button>
                  <button type="button" className="dt-btn" disabled={busy || sel.assistant_calls === 0} onClick={() => resetAi(sel.id)}><RotateCcw size={14} aria-hidden="true" />{t("Azzera le usate", "Reset used")}</button>
                </div>
              </div>
            ))}

            {acts === "template" && (invs.length === 0 ? <p className="dt-empty">{t("Nessun invito.", "No invitations.")}</p> : (
              <ul className="cu2-act-list">
                {invs.map((i) => (
                  <li key={i.id}>
                    <span><b>{invLabel(i)}</b><small>{t("Template", "Template")}: {themeLabel(i.theme)} · {i.theme_changed_at ? t(`cambio unico usato il ${fmtShort(i.theme_changed_at)}`, `one-time change used on ${fmtShort(i.theme_changed_at)}`) : t("cambio unico ancora disponibile", "one-time change still available")}</small></span>
                    {i.theme_changed_at ? <button type="button" className="dt-btn" disabled={busy} onClick={() => reopenTheme(i.id)}><RotateCcw size={14} aria-hidden="true" />{t("Riapri", "Reopen")}</button> : <span className="dt-st is-yes">{t("Disponibile", "Available")}</span>}
                  </li>
                ))}
              </ul>
            ))}

            {acts === "account" && (
              <ul className="cu2-act-list">
                <li><span><b>{t("Nome", "Name")}</b><small>{u.name || "—"}</small></span><button type="button" className="dt-btn" disabled={busy} onClick={changeName}><PenLine size={14} aria-hidden="true" />{t("Cambia", "Change")}</button></li>
                <li><span><b>Email</b><small>{u.email}</small></span><button type="button" className="dt-btn" disabled={busy} onClick={changeEmail}><Mail size={14} aria-hidden="true" />{t("Cambia", "Change")}</button></li>
                <li><span><b>{t("Link di accesso", "Sign-in link")}</b><small>{t("Email con il link personale per entrare", "Email with the personal sign-in link")}</small></span><button type="button" className="dt-btn" disabled={busy} onClick={sendLink}><Send size={14} aria-hidden="true" />{t("Invia", "Send")}</button></li>
                <li><span><b>{t("Ruolo", "Role")}</b><small>{t("Gli amministratori entrano nella console", "Administrators can open the console")}</small></span>
                  <select className="dt-select" value={u.role} onChange={(e) => setRole(e.target.value)} aria-label={t("Ruolo", "Role")} disabled={busy}>
                    <option value="user">{t("Cliente", "Customer")}</option>
                    <option value="admin">{t("Amministratore", "Administrator")}</option>
                  </select>
                </li>
              </ul>
            )}
          </section>
        );
      })()}

      <section className="dt-card">
        <h3 className="dt-h">{t("Contatti e CRM", "Contacts and CRM")}</h3>
        <div className="crm-wrap"><CrmFields userId={u.id} initial={{ phone: u.phone ?? "", source: u.source ?? "", notes: u.notes ?? "", tags: u.tags ?? [] }} /></div>
      </section>

      <section className="dt-card">
        <h3 className="dt-h">{t("Prodotti", "Products")}</h3>
        {d.pending.length + d.invitations.length + d.planners.length + (d.albums?.length ?? 0) === 0 ? (
          <p className="dt-empty">{t("Nessun invito, Save the date, planner o acquisto.", "No invitations, save the dates, planners or purchases.")}</p>
        ) : (
          <table className="dt-table dt-prods">
            <thead>
              <tr>
                <th className="c-kind">{t("Tipo", "Type")}</th>
                <th>{t("Titolo", "Title")}</th>
                <th className="c-st">{t("Stato", "Status")}</th>
                <th className="hide-md">{t("Dettagli", "Details")}</th>
                <th className="c-acts"><span className="sr-only">{t("Azioni", "Actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {d.pending.map((p) => (
                <tr key={p.id} className="is-pending">
                  <td className="c-kind"><span className="dt-kind"><Ticket size={13} aria-hidden="true" />{productName(p.product, p.plan)}</span></td>
                  <td className="dt-muted">{p.manual ? t(`Assegnato a mano · ${reasonName(p.manual.reason)}`, `Assigned by hand · ${reasonName(p.manual.reason)}`) : t("Dal negozio", "From the shop")}</td>
                  <td className="c-st"><span className="dt-st is-draft">{t("Da attivare", "To activate")}</span></td>
                  <td className="hide-md dt-muted">{fmtShort(p.created_at)}</td>
                  <td className="c-acts">
                    <button type="button" className="dt-ico" title={t("Ricorda via email", "Remind by email")} aria-label={t("Ricorda via email", "Remind by email")} onClick={sendLink} disabled={busy}><Send size={14} /></button>
                    <button type="button" className="dt-ico is-danger" title={t("Togli", "Remove")} aria-label={t("Togli", "Remove")} onClick={() => removePending(p.id)} disabled={busy}><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
              {d.invitations.map((i) => {
                const std = i.tier === "save_the_date";
                const live = i.edit_count >= 1;
                return (
                  <tr key={i.id}>
                    <td className="c-kind"><span className="dt-kind">{std ? <CalendarHeart size={13} aria-hidden="true" /> : <Mail size={13} aria-hidden="true" />}{std ? "Save the date" : t("Invito", "Invitation")}</span></td>
                    <td className="c-title"><b>{i.title || t("Senza titolo", "Untitled")}</b>{i.live && <span className="dt-editing">{t("sta modificando", "editing now")}</span>}</td>
                    <td className="c-st"><span className={`dt-st is-${live ? "yes" : "draft"}`}>{live ? t("Online", "Live") : t("Non online", "Not live")}</span></td>
                    <td className="hide-md dt-muted dt-ellip">{[i.event_date, `${i.views} ${t("visite", "visits")}`, std ? null : `${i.rsvps} ${t("risposte", "replies")}`, `AI ${Math.max(0, i.assistant_limit - i.assistant_calls)}/${i.assistant_limit}`].filter(Boolean).join(" · ")}</td>
                    <td className="c-acts">
                      <a className="dt-ico is-primary" href={`/admin/builder/${i.id}`} target="_blank" rel="noopener" title={t("Modifica nel builder", "Edit in the builder")} aria-label={t("Modifica nel builder", "Edit in the builder")}><PenLine size={14} /></a>
                      <a className="dt-ico" href={`/api/admin/invitations/${i.id}/view`} target="_blank" rel="noopener" title={t("Anteprima", "Preview")} aria-label={t("Anteprima", "Preview")}><Eye size={14} /></a>
                      {live && <a className="dt-ico" href={`/${std ? "s" : "i"}/${i.slug}`} target="_blank" rel="noopener" title={t("Pagina pubblica", "Public page")} aria-label={t("Pagina pubblica", "Public page")}><Globe size={14} /></a>}
                      {!std && <a className="dt-ico" href={`/inviti/${i.id}/risposte`} target="_blank" rel="noopener" title={t("Risposte", "Replies")} aria-label={t("Risposte", "Replies")}><ListChecks size={14} /></a>}
                      <button type="button" className="dt-ico" title={t("Dettaglio nella console", "Details in the console")} aria-label={t("Dettaglio nella console", "Details in the console")} onClick={() => onOpenInvitations(u.id)}><ExternalLink size={14} /></button>
                    </td>
                  </tr>
                );
              })}
              {(d.albums ?? []).map((al) => (
                <tr key={al.id}>
                  <td className="c-kind"><span className="dt-kind"><Camera size={13} aria-hidden="true" />{t("Album", "Album")}</span></td>
                  <td className="c-title"><b>{al.title || t("Senza titolo", "Untitled")}</b></td>
                  <td className="c-st"><span className={`dt-st is-${al.uploads_open ? "yes" : "muted"}`}>{al.uploads_open ? t("Aperto", "Open") : t("Chiuso", "Closed")}</span></td>
                  <td className="hide-md dt-muted">{[al.event_date, t(`${al.photos} / ${al.photo_limit || "∞"} foto`, `${al.photos} / ${al.photo_limit || "∞"} photos`), t(`${al.guests} ospiti`, `${al.guests} guests`)].filter(Boolean).join(" · ")}</td>
                  <td className="c-acts">
                    <a className="dt-ico is-primary" href={`/admin/album/${al.id}`} title={t("Scheda dell'album", "Album page")} aria-label={t("Scheda dell'album", "Album page")}><Eye size={14} /></a>
                    <a className="dt-ico" href={`/album/${al.id}`} target="_blank" rel="noopener" title={t("Apri il cruscotto del cliente", "Open the customer's dashboard")} aria-label={t("Apri il cruscotto del cliente", "Open the customer's dashboard")}><ExternalLink size={14} /></a>
                  </td>
                </tr>
              ))}
              {d.planners.map((p) => (
                <tr key={p.id}>
                  <td className="c-kind"><span className="dt-kind"><BookOpen size={13} aria-hidden="true" />Planner</span></td>
                  <td className="c-title"><b>{p.title || t("Senza titolo", "Untitled")}</b></td>
                  <td className="c-st"><span className="dt-st is-muted">{p.invitation_id ? t("Collegato", "Linked") : t("Da solo", "Standalone")}</span></td>
                  <td className="hide-md dt-muted">{[p.event_date, t(`${p.tasks_done}/${p.tasks} attività`, `${p.tasks_done}/${p.tasks} tasks`)].filter(Boolean).join(" · ")}</td>
                  <td className="c-acts"><a className="dt-ico" href={`/admin/planner/${p.id}`} target="_blank" rel="noopener" title={t("Apri il planner", "Open the planner")} aria-label={t("Apri il planner", "Open the planner")}><Eye size={14} /></a></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <div className="cu2-orders">
        <section className="dt-card">
          <h3 className="dt-h">{t("Ordini", "Orders")} <i>{d.orders.length}</i></h3>
          {d.orders.length === 0 ? <p className="dt-empty">{t("Nessun ordine.", "No orders.")}</p> : (
            <table className="dt-table dt-mini">
              <tbody>
                {d.orders.map((o) => (
                  <tr key={o.id}>
                    <td className="c-date">{fmtShort(o.created_at)}</td>
                    <td><b>{productName(o.product, o.plan)}</b>{o.manual ? <small>{t(`a mano · ${reasonName(o.manual.reason)}`, `by hand · ${reasonName(o.manual.reason)}`)}</small> : null}</td>
                    <td className="c-st"><span className={`dt-st is-${o.invitation_id || o.planner_id || o.album_id ? "yes" : "draft"}`}>{o.invitation_id || o.planner_id || o.album_id ? t("Attivato", "Activated") : o.status === "paid" ? t("Da attivare", "To activate") : t("In attesa", "Pending")}</span></td>
                    <td className="c-id hide-sm"><CopyId value={o.id} keep={10} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}
