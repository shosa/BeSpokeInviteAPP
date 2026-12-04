"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Minus, Plus, Search, Send, User, X } from "lucide-react";
import { EVENT_TYPES } from "@inviteme/shared";
import { useLang } from "@/lib/lang";
import { Switch } from "../ui/Switch";
import { fmtDate, fmtShort } from "./format";
import { ProductChips, initials } from "./AdminEvents";
import { useCrumbs } from "./crumbs";
import type { Go } from "./types";

type State = "on" | "work" | "todo" | "off";
type Studio = {
  id: string; name: string; email: string; active: boolean; clients: number;
  credits: { invitations: number; planners: number };
  plan: { invitations: number; planners: number; renewDay: number; rollover: boolean };
  nextRenewal: string | null;
  createdAt?: string;
};
type ClientRow = { id: string; name: string; email: string; eventType: string; eventDate: string | null; archived: boolean; createdAt: string; access: boolean; products: Record<"invitation" | "savethedate" | "planner" | "album", State> };
type Detail = Studio & { clientRows: ClientRow[]; ledger: { at: string; what: string; invitations: number; planners: number; by: string | null }[] };

// Wedding planner (Bespoke Pro): elenco degli studi in tabella; un clic apre la pagina dello studio
// (/admin/wedding-planner/<id>) con crediti, piano mensile, clienti, movimenti ed eliminazione. Il pagamento è fuori dal sito.
export function AdminPro({ openId, onOpen, go }: { openId?: string; onOpen: (id: string | undefined) => void; go: Go }) {
  const en = useLang() === "en";
  const t = (it: string, eng: string) => (en ? eng : it);
  const [list, setList] = useState<Studio[] | null>(null);
  const [q, setQ] = useState("");
  const [view, setView] = useState<"all" | "active" | "plan" | "empty" | "off">("all");
  const [adding, setAdding] = useState(false);
  const [nw, setNw] = useState({ email: "", name: "", notify: true });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setList((await fetch("/api/admin/pro").then((r) => (r.ok ? r.json() : [])).catch(() => [])) as Studio[]);
  }, []);
  useEffect(() => { if (!openId) void load(); }, [openId, load]);

  const VIEWS: { id: typeof view; it: string; en: string; test: (s: Studio) => boolean }[] = [
    { id: "all", it: "Tutti", en: "All", test: () => true },
    { id: "active", it: "Attivi", en: "Active", test: (s) => s.active },
    { id: "plan", it: "Con piano mensile", en: "Monthly plan", test: (s) => s.plan.invitations + s.plan.planners > 0 },
    { id: "empty", it: "Senza crediti", en: "No credits", test: (s) => s.active && s.credits.invitations + s.credits.planners === 0 },
    { id: "off", it: "Sospesi", en: "Suspended", test: (s) => !s.active },
  ];
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    const v = VIEWS.find((x) => x.id === view)!;
    return (list ?? []).filter((s) => v.test(s) && (!n || `${s.name} ${s.email}`.toLowerCase().includes(n)));
  }, [list, q, view]); // eslint-disable-line react-hooks/exhaustive-deps

  if (openId) return <StudioPage id={openId} go={go} onBack={() => onOpen(undefined)} />;

  async function addStudio(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await fetch("/api/admin/pro", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(nw) });
    const out = (await res.json().catch(() => ({}))) as { error?: string; id?: string };
    setBusy(false);
    if (!res.ok || !out.id) return toast.error(out.error ?? t("Studio non aggiunto", "Studio not added"));
    toast.success(t("Studio aggiunto", "Studio added"));
    setAdding(false);
    setNw({ email: "", name: "", notify: true });
    onOpen(out.id);
  }

  return (
    <div className="dt-page ev">
      <div className="ev-views" role="tablist" aria-label={t("Viste", "Views")}>
        {VIEWS.map((v) => (
          <button key={v.id} type="button" role="tab" aria-selected={view === v.id} className={view === v.id ? "is-on" : ""} onClick={() => setView(v.id)}>
            {t(v.it, v.en)} <i>{(list ?? []).filter(v.test).length}</i>
          </button>
        ))}
      </div>
      <div className="ev-filters">
        <label className="dt-search ev-search"><Search size={14} aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Cerca studio o email…", "Search studio or email…")} aria-label={t("Cerca studi", "Search studios")} /></label>
        <button type="button" className="dt-btn is-primary ev-sort" onClick={() => setAdding(true)}><Plus size={14} aria-hidden="true" />{t("Aggiungi studio", "Add studio")}</button>
      </div>

      <div className="dt-card">
        <div className="dt-count">{list ? t(`${shown.length} studi`, `${shown.length} studios`) : t("Caricamento…", "Loading…")}</div>
        {list && list.length === 0 ? (
          <div className="dt-empty apro-empty2">
            <b>{t("Nessuno studio Pro", "No Pro studios")}</b>
            <span>{t("Aggiungi un wedding planner con la sua email: avrà un'area per gestire clienti, inviti, Save the date, planner e album con i crediti che gli assegni.", "Add a wedding planner by email: they get an area to manage clients, invitations, save the dates, planners and albums with the credits you assign.")}</span>
          </div>
        ) : list && shown.length === 0 ? <p className="dt-empty">{t("Nessuno studio con questi filtri.", "No studios match these filters.")}</p> : list && (
          <div className="ev-scroll">
            <table className="dt-table apro-table">
              <thead>
                <tr>
                  <th className="c-who">{t("Studio", "Studio")}</th>
                  <th className="c-num">{t("Crediti invito", "Invitation credits")}</th>
                  <th className="c-num">{t("Crediti planner", "Planner credits")}</th>
                  <th className="c-plan hide-sm">{t("Piano mensile", "Monthly plan")}</th>
                  <th className="c-num hide-sm">{t("Clienti", "Clients")}</th>
                  <th className="c-st">{t("Stato", "Status")}</th>
                  <th className="c-date hide-md">{t("Dal", "Since")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => (
                  <tr key={s.id} tabIndex={0} onClick={() => onOpen(s.id)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(s.id); }}>
                    <td className="c-who"><span className="dt-whobox"><span className="dt-av" aria-hidden="true">{initials(s.name)}</span><span className="dt-who"><b>{s.name}<em className="dt-pro">PRO</em></b><small>{s.email}</small></span></span></td>
                    <td className="c-num"><span className={s.credits.invitations ? "" : "apro-zero"}>{s.credits.invitations}</span></td>
                    <td className="c-num"><span className={s.credits.planners ? "" : "apro-zero"}>{s.credits.planners}</span></td>
                    <td className="c-plan hide-sm">{s.plan.invitations + s.plan.planners ? <><b>{t(`${s.plan.invitations} inviti + ${s.plan.planners} planner`, `${s.plan.invitations} inv. + ${s.plan.planners} planners`)}</b><small>{s.nextRenewal ? t(`rinnovo ${fmtShort(s.nextRenewal)}`, `renews ${fmtShort(s.nextRenewal)}`) : ""}</small></> : <span className="dt-muted">{t("Crediti a mano", "Manual credits")}</span>}</td>
                    <td className="c-num hide-sm">{s.clients}</td>
                    <td className="c-st"><span className={`dt-st is-${s.active ? "yes" : "muted"}`}>{s.active ? t("Attivo", "Active") : t("Sospeso", "Suspended")}</span></td>
                    <td className="c-date hide-md">{s.createdAt ? fmtShort(s.createdAt) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {adding && (
        <div className="demo-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setAdding(false); }}>
          <form className="demo-modal apro-modal" role="dialog" aria-modal="true" aria-labelledby="apro-new" onSubmit={addStudio}>
            <header className="apro-modal-head">
              <h2 id="apro-new">{t("Aggiungi studio", "Add studio")}</h2>
              <button type="button" className="dt-x" aria-label={t("Chiudi", "Close")} onClick={() => setAdding(false)}><X size={16} aria-hidden="true" /></button>
            </header>
            <p className="dt-note">{t("L'email diventa l'accesso dello studio: se esiste già un cliente con questa email, diventa uno studio.", "The email becomes the studio's login: if a customer with this email exists, it becomes a studio.")}</p>
            <label className="apro-f">{t("Nome dello studio", "Studio name")}<input className="dt-select" value={nw.name} onChange={(e) => setNw({ ...nw, name: e.target.value })} placeholder="Lucia Marchetti Events" maxLength={120} required autoFocus /></label>
            <label className="apro-f">Email<input className="dt-select" type="email" value={nw.email} onChange={(e) => setNw({ ...nw, email: e.target.value })} placeholder="studio@email.it" maxLength={200} required /></label>
            <label className="cu2-check"><input type="checkbox" checked={nw.notify} onChange={(e) => setNw({ ...nw, notify: e.target.checked })} />{t("Manda subito il link di accesso", "Send the access link now")}</label>
            <button type="submit" className="dt-btn is-primary" disabled={busy}>{t("Aggiungi", "Add")}</button>
          </form>
        </div>
      )}
    </div>
  );
}

// Pagina di uno studio: testata con i numeri, crediti, piano mensile, clienti, movimenti ed eliminazione.
function StudioPage({ id, go, onBack }: { id: string; go: Go; onBack: () => void }) {
  const en = useLang() === "en";
  const t = (it: string, eng: string) => (en ? eng : it);
  const [d, setD] = useState<Detail | null | undefined>(undefined);
  const [plan, setPlan] = useState({ invitations: "0", planners: "0", renewDay: "1", rollover: false });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [products, setProducts] = useState<"keep" | "remove">("keep");

  const load = useCallback(async () => {
    const x = (await fetch(`/api/admin/pro/${id}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as Detail | null;
    setD(x);
    if (x) setPlan({ invitations: String(x.plan.invitations), planners: String(x.plan.planners), renewDay: String(x.plan.renewDay), rollover: x.plan.rollover });
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useCrumbs(d ? [{ label: d.name }] : null);

  const back = <button type="button" className="dt-back" onClick={onBack}><ArrowLeft size={15} aria-hidden="true" />{t("Tutti gli studi", "All studios")}</button>;
  if (d === null) return <div className="dt-page">{back}<div className="dt-card"><p className="dt-empty">{t("Studio non trovato.", "Studio not found.")}</p></div></div>;
  if (!d) return <div className="dt-page">{back}<p className="hint">{t("Caricamento…", "Loading…")}</p></div>;

  async function send(url: string, method: string, body: unknown, ok: string) {
    setBusy(true);
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const out = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) { toast.error(out.error ?? t("Operazione non riuscita", "Something went wrong")); return false; }
    toast.success(ok);
    return true;
  }
  const s = d;
  async function credits(inv: number, pl: number) {
    if (await send(`/api/admin/pro/${s.id}/credits`, "POST", { invitations: inv, planners: pl, reason: reason.trim() || undefined }, t("Crediti aggiornati", "Credits updated"))) { setReason(""); await load(); }
  }
  async function savePlan(e: React.FormEvent) {
    e.preventDefault();
    if (await send(`/api/admin/pro/${s.id}`, "PATCH", { plan: { invitations: Number(plan.invitations), planners: Number(plan.planners), renewDay: Number(plan.renewDay), rollover: plan.rollover } }, t("Piano salvato", "Plan saved"))) await load();
  }
  async function setActive(active: boolean) {
    if (await send(`/api/admin/pro/${s.id}`, "PATCH", { active }, active ? t("Studio attivo", "Studio active") : t("Studio sospeso", "Studio suspended"))) await load();
  }
  async function accessLink() {
    await send(`/api/admin/users/${s.id}/access-link`, "POST", undefined, t(`Link di accesso inviato a ${s.email}`, `Access link sent to ${s.email}`));
  }
  async function removeStudio() {
    if (await send(`/api/admin/pro/${s.id}?confirm=${encodeURIComponent(confirmName)}&products=${products}`, "DELETE", undefined, t(`Studio «${s.name}» eliminato`, `Studio «${s.name}» deleted`))) onBack();
  }
  const typeName = (x: string) => { const e = EVENT_TYPES.find((y) => y.id === x); return e ? (en ? e.labelEn : e.label) : x; };
  const planOn = s.plan.invitations + s.plan.planners > 0;
  const CREDITS: { key: "invitations" | "planners"; label: string; hint: string }[] = [
    { key: "invitations", label: t("Crediti invito", "Invitation credits"), hint: t("Ognuno crea invito, Save the date e album di un cliente", "Each creates a client's invitation, save the date and album") },
    { key: "planners", label: t("Crediti planner", "Planner credits"), hint: t("Ognuno crea il planner di un cliente", "Each creates a client's planner") },
  ];

  return (
    <div className="dt-page evp apro2">
      <div className="evp-top">
        {back}
        <div className="evp-acts">
          <button type="button" className="dt-btn" disabled={busy} onClick={accessLink}><Send size={14} aria-hidden="true" />{t("Link di accesso", "Sign-in link")}</button>
          <button type="button" className="dt-btn" onClick={() => go("clienti", { userId: s.id })}><User size={14} aria-hidden="true" />{t("Scheda cliente", "Customer")}</button>
        </div>
      </div>

      <section className="dt-card evp-head">
        <div className="evp-id">
          <span className="evp-kicker">{t("Studio Pro", "Pro studio")} · {s.email}{s.createdAt ? ` · ${t(`dal ${fmtDate(s.createdAt)}`, `since ${fmtDate(s.createdAt)}`)}` : ""}</span>
          <h2>{s.name}</h2>
          <span className="apro-state"><Switch checked={s.active} onChange={setActive} label={s.active ? t("Attivo: crea clienti e usa i crediti", "Active: creates clients and uses credits") : t("Sospeso: vede i suoi clienti ma non crea niente", "Suspended: sees its clients but can't create anything")} /></span>
        </div>
        <dl className="evp-stats">
          <div><dt>{t("Crediti invito", "Invitation credits")}</dt><dd>{s.credits.invitations}</dd></div>
          <div><dt>{t("Crediti planner", "Planner credits")}</dt><dd>{s.credits.planners}</dd></div>
          <div><dt>{t("Clienti", "Clients")}</dt><dd>{s.clientRows.length}</dd></div>
        </dl>
      </section>

      <div className="evp-grid">
        <div className="evp-col">
          <section className="dt-card">
            <h3 className="dt-h">{t("Crediti", "Credits")}</h3>
            <div className="apro-credits2">
              {CREDITS.map((c) => (
                <div key={c.key} className="apro-credit2">
                  <div><b>{c.label}</b><small>{c.hint}</small></div>
                  <strong>{s.credits[c.key]}</strong>
                  <div className="apro-step">
                    <button type="button" className="dt-btn" aria-label={t("Togli 1", "Remove 1")} disabled={busy || s.credits[c.key] < 1} onClick={() => credits(c.key === "invitations" ? -1 : 0, c.key === "planners" ? -1 : 0)}><Minus size={14} aria-hidden="true" /></button>
                    <button type="button" className="dt-btn" disabled={busy} onClick={() => credits(c.key === "invitations" ? 1 : 0, c.key === "planners" ? 1 : 0)}>+1</button>
                    <button type="button" className="dt-btn is-primary" disabled={busy} onClick={() => credits(c.key === "invitations" ? 5 : 0, c.key === "planners" ? 5 : 0)}>+5</button>
                  </div>
                </div>
              ))}
              <label className="apro-f">{t("Motivo (facoltativo, finisce nei movimenti)", "Reason (optional, shown in the activity)")}<input className="dt-select" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("Es. pagamento di novembre", "E.g. November payment")} maxLength={160} /></label>
            </div>
          </section>

          <section className="dt-card">
            <h3 className="dt-h">{t("Piano mensile", "Monthly plan")}<i>{planOn ? t(`${s.plan.invitations} + ${s.plan.planners}`, `${s.plan.invitations} + ${s.plan.planners}`) : t("nessuno", "none")}</i></h3>
            <form className="apro-plan" onSubmit={savePlan}>
              <div className="apro-plan-row">
                <label className="apro-f">{t("Inviti al mese", "Invitations / month")}<input className="dt-select" inputMode="numeric" value={plan.invitations} onChange={(e) => setPlan({ ...plan, invitations: e.target.value.replace(/\D/g, "") })} /></label>
                <label className="apro-f">{t("Planner al mese", "Planners / month")}<input className="dt-select" inputMode="numeric" value={plan.planners} onChange={(e) => setPlan({ ...plan, planners: e.target.value.replace(/\D/g, "") })} /></label>
                <label className="apro-f">{t("Giorno di rinnovo", "Renewal day")}<input className="dt-select" inputMode="numeric" value={plan.renewDay} onChange={(e) => setPlan({ ...plan, renewDay: e.target.value.replace(/\D/g, "") })} /></label>
              </div>
              <div className="dt-chips" role="radiogroup" aria-label={t("Crediti non usati", "Unused credits")}>
                <button type="button" role="radio" aria-checked={!plan.rollover} className={!plan.rollover ? "is-on" : ""} onClick={() => setPlan({ ...plan, rollover: false })}>{t("Si perdono al rinnovo", "Expire at renewal")}</button>
                <button type="button" role="radio" aria-checked={plan.rollover} className={plan.rollover ? "is-on" : ""} onClick={() => setPlan({ ...plan, rollover: true })}>{t("Si accumulano", "Carry over")}</button>
              </div>
              <p className="dt-note">{s.nextRenewal && planOn ? t(`Prossimo rinnovo: ${fmtDate(s.nextRenewal)} · +${s.plan.invitations} inviti, +${s.plan.planners} planner`, `Next renewal: ${fmtDate(s.nextRenewal)} · +${s.plan.invitations} invitations, +${s.plan.planners} planners`) : t("Con 0 e 0 i crediti si assegnano solo a mano. Il giorno va da 1 a 28.", "With 0 and 0 credits are assigned by hand only. The day goes from 1 to 28.")}</p>
              <button type="submit" className="dt-btn is-primary" disabled={busy}>{t("Salva piano", "Save plan")}</button>
            </form>
          </section>

          <section className="dt-card dt-danger">
            <h3 className="dt-h">{t("Elimina studio", "Delete studio")}</h3>
            <div className="apro-plan">
              <p className="dt-note">{t(`Vanno via lo studio, i suoi ${s.clientRows.length} clienti, gli accessi dati alle coppie, i movimenti dei crediti e gli acquisti non ancora attivati. L'account ${s.email} resta, come cliente normale.`, `The studio, its ${s.clientRows.length} clients, couple access, credit activity and unactivated purchases are removed. The ${s.email} account stays, as a normal customer.`)}</p>
              <div className="alb-adm-choice" role="radiogroup" aria-label={t("Prodotti dei clienti", "Client products")}>
                <label><input type="radio" name="apro-products" checked={products === "keep"} onChange={() => setProducts("keep")} />{t("Lascia inviti, Save the date, planner e album già creati nell'account dello studio", "Keep invitations, save the dates, planners and albums already created in the studio's account")}</label>
                <label><input type="radio" name="apro-products" checked={products === "remove"} onChange={() => setProducts("remove")} />{t("Elimina anche quelli, con risposte e foto", "Delete those too, with replies and photos")}</label>
              </div>
              <label className="dt-confirm">{t("Scrivi", "Type")} <code>{s.name}</code> {t("per confermare", "to confirm")}<input className="dt-select" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} /></label>
              <button type="button" className="dt-btn is-danger" disabled={busy || confirmName.trim() !== s.name.trim()} onClick={removeStudio}>{t("Elimina definitivamente", "Delete permanently")}</button>
            </div>
          </section>
        </div>

        <div className="evp-col">
          <section className="dt-card">
            <h3 className="dt-h">{t("Clienti dello studio", "Studio clients")} <i>{s.clientRows.length}</i></h3>
            {s.clientRows.length === 0 ? <p className="dt-empty">{t("Lo studio non ha ancora clienti.", "The studio has no clients yet.")}</p> : (
              <div className="ev-scroll">
                <table className="dt-table apro-clients">
                  <thead><tr><th>{t("Cliente", "Client")}</th><th className="c-date">{t("Data", "Date")}</th><th className="c-prods">{t("Prodotti", "Products")}</th><th className="c-acc hide-sm">{t("Coppia", "Couple")}</th></tr></thead>
                  <tbody>
                    {s.clientRows.map((c) => (
                      <tr key={c.id} className={c.archived ? "is-archived" : ""}>
                        <td><b>{c.name}</b><small>{[typeName(c.eventType), c.email, c.archived ? t("archiviato", "archived") : ""].filter(Boolean).join(" · ")}</small></td>
                        <td className="c-date">{c.eventDate ? fmtShort(c.eventDate) : <span className="dt-muted">—</span>}</td>
                        <td className="c-prods"><ProductChips p={c.products} en={en} /></td>
                        <td className="c-acc hide-sm">{c.access ? t("Accesso dato", "Has access") : <span className="dt-muted">{t("Solo studio", "Studio only")}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="dt-card">
            <h3 className="dt-h">{t("Movimenti dei crediti", "Credit activity")} <i>{s.ledger.length}</i></h3>
            {s.ledger.length === 0 ? <p className="dt-empty">{t("Ancora nessun movimento.", "No activity yet.")}</p> : (
              <div className="ev-scroll">
                <table className="dt-table apro-ledger">
                  <thead><tr><th className="c-date">{t("Data", "Date")}</th><th>{t("Movimento", "Activity")}</th><th className="c-num">{t("Inviti", "Inv.")}</th><th className="c-num">Planner</th></tr></thead>
                  <tbody>
                    {s.ledger.map((m, i) => (
                      <tr key={i}>
                        <td className="c-date">{fmtShort(m.at)}</td>
                        <td><b>{m.what}</b>{m.by ? <small>{m.by}</small> : null}</td>
                        <td className={`c-num ${m.invitations > 0 ? "is-plus" : m.invitations < 0 ? "is-minus" : ""}`}>{m.invitations ? `${m.invitations > 0 ? "+" : "−"}${Math.abs(m.invitations)}` : "—"}</td>
                        <td className={`c-num ${m.planners > 0 ? "is-plus" : m.planners < 0 ? "is-minus" : ""}`}>{m.planners ? `${m.planners > 0 ? "+" : "−"}${Math.abs(m.planners)}` : "—"}</td>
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
