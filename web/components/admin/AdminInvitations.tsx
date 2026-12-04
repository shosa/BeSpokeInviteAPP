"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, ChevronDown, Eye, Globe, ListChecks, PenLine, Search, Trash2, X } from "lucide-react";
import { useT } from "@/lib/lang";
import { fmtShort } from "./format";
import type { Go } from "./types";
import { useCrumbs } from "./crumbs";

// Inviti dei clienti: ricerca, filtri (anche per attività nell'editor), dettaglio con la cronologia delle modifiche,
// azioni (richieste AI, elimina con conferma dello slug).
type Row = { pro?: boolean;
  id: string; slug: string; status: "draft" | "paid"; created_at: string; views: number; edit_count: number; tier?: string | null;
  model: string | null; theme: string | null; title: string | null; user_id: string; email: string; name: string;
  rsvps: number; guests: number;
  last_edit_at: string | null; last_published_at: string | null; live: boolean; dirty: boolean;
  assistant_calls: number; assistant_limit: number;
};
type Session = { start: string; end: string; saves: number; sections: string[]; published: boolean };
type Detail = Row & {
  assistant_calls: number;
  assistant_bonus: number;
  assistant_limit: number;
  config: { event?: Record<string, unknown>; blocks?: { type: string }[]; addons?: string[] };
  guests: unknown[];
  rsvps: { id: string; answers: Record<string, unknown>; created_at: string }[];
  orders: { id: string; amount_cents: number; currency: string; source: string; status: string; created_at: string }[];
  sessions: Session[];
  planner: { setupDone?: boolean } | null;
};

const loc = () => (typeof document !== "undefined" && document.documentElement.lang === "en" ? "en-GB" : "it-IT");
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(loc(), { day: "numeric", month: "short", year: "numeric" });
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString(loc(), { hour: "2-digit", minute: "2-digit" });
// «3 minuti fa», «ieri», «12 nov»: quando è stato modificato l'ultima volta.
function ago(iso: string | null, en: boolean): string {
  if (!iso) return "—";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return en ? "just now" : "adesso";
  if (m < 60) return en ? `${m} min ago` : `${m} min fa`;
  const h = Math.round(m / 60);
  if (h < 24) return en ? `${h} h ago` : `${h} ore fa`;
  const d = Math.round(h / 24);
  if (d === 1) return en ? "yesterday" : "ieri";
  if (d < 7) return en ? `${d} days ago` : `${d} giorni fa`;
  return fmtDate(iso);
}
const fmtEur = (cents: number, currency = "EUR") => new Intl.NumberFormat(loc(), { style: "currency", currency }).format(cents / 100);

// tier="save_the_date": la stessa lista per la voce «Save the date» della console (gli inviti la escludono).
export function AdminInvitations({ initialUser, onClearUser, initialOpen, tier, onOpenChange, go }: { initialUser?: string; onClearUser?: () => void; initialOpen?: string; tier?: "save_the_date"; onOpenChange?: (id: string | undefined) => void; go?: Go }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"" | "paid" | "draft">("");
  const [user, setUser] = useState(initialUser ?? "");
  const [rows, setRows] = useState<Row[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [openId, setOpenId] = useState<string | null>(initialOpen ?? null);
  const [activity, setActivity] = useState<"" | "live" | "dirty" | "never" | "stale">("");
  const en = t("it", "en") === "en";

  useEffect(() => setUser(initialUser ?? ""), [initialUser]);
  useEffect(() => { setOpenId(initialOpen ?? null); }, [initialOpen]);

  const load = useCallback(async (offset: number, append: boolean) => {
    setLoading(true);
    const p = new URLSearchParams({ offset: String(offset) });
    if (q.trim()) p.set("q", q.trim());
    if (status) p.set("status", status);
    if (user) p.set("user", user);
    if (activity) p.set("activity", activity);
    if (tier) p.set("tier", tier);
    const res = await fetch(`/api/admin/invitations?${p}`);
    setLoading(false);
    if (!res.ok) return toast.error(t("Elenco non disponibile", "List not available"));
    const data = (await res.json()) as { rows: Row[]; hasMore: boolean };
    setRows((r) => (append ? [...r, ...data.rows] : data.rows));
    setHasMore(data.hasMore);
  }, [q, status, user, activity, tier]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const timer = setTimeout(() => load(0, false), 250);
    return () => clearTimeout(timer);
  }, [load]);

  const std = tier === "save_the_date";
  const open = (id: string | null) => { setOpenId(id); onOpenChange?.(id ?? undefined); window.scrollTo({ top: 0 }); };
  if (openId) return <InvitationPage id={openId} std={std} go={go} onBack={() => open(null)} onChanged={() => load(0, false)} />;

  const ACTIVITY = [["", "Tutti", "All"], ["live", "In modifica ora", "Editing now"], ["dirty", "Da pubblicare", "To publish"], ["never", "Non online", "Not live"], ["stale", "Fermi da 7 giorni", "Idle 7 days"]] as const;
  return (
    <div className="dt-page">
      <div className="dt-bar">
        <div className="dt-chips" role="tablist" aria-label={t("Attività nell'editor", "Editor activity")}>
          {ACTIVITY.map(([v, label, enl]) => (
            <button key={v} type="button" role="tab" aria-selected={activity === v} className={activity === v ? "is-on" : ""} onClick={() => setActivity(v)}>{t(label, enl)}</button>
          ))}
          {user && <button type="button" className="is-on" onClick={() => { setUser(""); onClearUser?.(); }}>{t("Solo di un cliente", "One customer only")} <X size={12} aria-hidden="true" /></button>}
        </div>
        <div className="dt-tools">
          <select className="dt-select" value={status} onChange={(e) => setStatus(e.target.value as "" | "paid" | "draft")} aria-label={t("Stato", "Status")}>
            <option value="">{t("Pagati e bozze", "Paid and drafts")}</option>
            <option value="paid">{t("Pagati", "Paid")}</option>
            <option value="draft">{t("Bozze", "Drafts")}</option>
          </select>
          <label className="dt-search"><Search size={14} aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Cerca titolo, link, email o ID…", "Search title, link, email or ID…")} aria-label={t("Cerca", "Search")} /></label>
        </div>
      </div>

      <div className="dt-card">
        <div className="dt-count">{loading && rows.length === 0 ? t("Caricamento…", "Loading…") : `${rows.length}${hasMore ? "+" : ""} ${std ? "Save the date" : rows.length === 1 ? t("invito", "invitation") : t("inviti", "invitations")}`}</div>
        {!loading && rows.length === 0 ? <p className="dt-empty">{t("Nessun risultato con questi filtri.", "Nothing matches these filters.")}</p> : (
          <table className="dt-table dt-invs">
            <thead>
              <tr>
                <th>{std ? "Save the date" : t("Invito", "Invitation")}</th>
                <th className="hide-sm">{t("Cliente", "Customer")}</th>
                <th className="c-st">{t("Stato", "Status")}</th>
                <th className="c-date hide-md">{t("Ultima modifica", "Last edit")}</th>
                <th className="c-date hide-md">{t("Creato", "Created")}</th>
                <th className="c-num hide-sm">{t("Visite", "Visits")}</th>
                {!std && <th className="c-num hide-sm">{t("Risposte", "Replies")}</th>}
                <th className="c-num hide-md">AI</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = r.live ? ["live", t("In modifica ora", "Editing now")] : r.dirty ? ["draft", t("Da pubblicare", "To publish")] : r.edit_count >= 1 ? ["yes", t("Online", "Live")] : ["muted", r.status === "paid" ? t("Non online", "Not live") : t("Bozza", "Draft")];
                return (
                  <tr key={r.id} onClick={() => open(r.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") open(r.id); }}>
                    <td><b>{r.title || t("Senza titolo", "Untitled")}</b><small>{r.slug}</small></td>
                    <td className="hide-sm"><b>{r.name || r.email}{r.pro && <em className="dt-pro" title="Studio Pro (wedding planner)">PRO</em>}</b>{r.name ? <small>{r.email}</small> : null}</td>
                    <td className="c-st"><span className={`dt-st is-${st[0]}`}>{st[1]}</span></td>
                    <td className="c-date hide-md">{ago(r.last_edit_at, en)}</td>
                    <td className="c-date hide-md">{fmtShort(r.created_at)}</td>
                    <td className="c-num hide-sm">{r.views}</td>
                    {!std && <td className="c-num hide-sm">{r.rsvps}</td>}
                    <td className="c-num hide-md" title={t("Richieste rimaste su disponibili", "Requests left of available")}>{Math.max(0, r.assistant_limit - r.assistant_calls)}/{r.assistant_limit}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {hasMore && <button type="button" className="dt-btn" style={{ justifySelf: "center" }} disabled={loading} onClick={() => load(rows.length, true)}>{t("Carica altri", "Load more")}</button>}
    </div>
  );
}

// Pagina di un invito o di un Save the date (/admin/inviti/<id>, /admin/save-the-date/<id>).
function InvitationPage({ id, std, go, onBack, onChanged }: { id: string; std: boolean; go?: Go; onBack: () => void; onChanged: () => void }) {
  const t = useT();
  const en = t("it", "en") === "en";
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const fetchDetail = useCallback(async () => {
    setErr(null);
    const res = await fetch(`/api/admin/invitations/${id}`);
    if (!res.ok) return setErr(t("Non trovato", "Not found"));
    setD((await res.json()) as Detail);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setD(null);
    fetchDetail();
    setConfirm("");
  }, [fetchDetail]);

  async function setCalls(n: number) {
    setBusy(true);
    const res = await fetch(`/api/admin/invitations/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assistantCalls: n }) });
    setBusy(false);
    if (!res.ok) return toast.error(t("Operazione non riuscita", "Something went wrong"));
    toast.success(n === 0 ? t("Richieste AI azzerate.", "AI requests reset.") : t("Richieste AI esaurite.", "AI requests used up."));
    fetchDetail();
  }

  async function remove() {
    if (!d) return;
    setBusy(true);
    const res = await fetch(`/api/admin/invitations/${id}?confirm=${encodeURIComponent(d.slug)}`, { method: "DELETE" });
    const data = (await res.json().catch(() => ({}))) as { error?: string; removedFiles?: number };
    setBusy(false);
    if (!res.ok) return toast.error(data.error ?? t("Eliminazione non riuscita", "Delete failed"));
    toast.success(t(`Eliminato${data.removedFiles ? `, con ${data.removedFiles} foto non più usate` : ""}.`, `Deleted${data.removedFiles ? `, with ${data.removedFiles} unused photos` : ""}.`));
    onChanged();
    onBack();
  }

  useCrumbs(d ? [
    { label: d.name || d.email, go: go ? () => go("clienti", { userId: d.user_id }) : undefined },
    { label: d.config.event?.title ? String(d.config.event.title) : d.slug },
  ] : null);
  const back = <button type="button" className="dt-back" onClick={onBack}><ArrowLeft size={15} aria-hidden="true" />{std ? t("Tutti i Save the date", "All save the dates") : t("Tutti gli inviti", "All invitations")}</button>;
  if (err) return <div className="dt-page">{back}<div className="dt-card"><p className="dt-empty">{err}</p></div></div>;
  if (!d) return <div className="dt-page">{back}<p className="hint">{t("Caricamento…", "Loading…")}</p></div>;
  const isStd = d.tier === "save_the_date";
  const live = d.edit_count >= 1;
  const st = d.live ? ["live", t("In modifica ora", "Editing now")] : d.dirty ? ["draft", t("Da pubblicare", "To publish")] : live ? ["yes", t("Online", "Live")] : ["muted", d.status === "paid" ? t("Non online", "Not live") : t("Bozza", "Draft")];

  return (
    <div className="dt-page ordp">
      {back}
      <header className="dt-card ordp-head">
        <div className="ordp-id">
          <small>{isStd ? "Save the date" : t("Invito", "Invitation")} · <code>/{isStd ? "s" : "i"}/{d.slug}</code> · {t("creato il", "created")} {fmtDate(d.created_at)}</small>
          <h2>{d.config.event?.title ? String(d.config.event.title) : d.slug}</h2>
          <div className="ordp-tags"><span className={`dt-st is-${st[0]}`}>{st[1]}</span>{go ? <button type="button" className="dt-link" onClick={() => go("clienti", { userId: d.user_id })}>{d.name || d.email}</button> : <span>{d.name || d.email}</span>}</div>
        </div>
        <div className="dt-acts ordp-acts">
          <a className="dt-btn is-primary" href={`/admin/builder/${d.id}`} target="_blank" rel="noopener"><PenLine size={14} aria-hidden="true" />{t("Modifica nel builder", "Edit in the builder")}</a>
          <a className="dt-btn" href={`/api/admin/invitations/${d.id}/view`} target="_blank" rel="noopener"><Eye size={14} aria-hidden="true" />{live ? t("Anteprima bozza", "Draft preview") : t("Anteprima", "Preview")}</a>
          {live && <a className="dt-btn" href={`/${isStd ? "s" : "i"}/${d.slug}`} target="_blank" rel="noopener"><Globe size={14} aria-hidden="true" />{t("Pagina pubblica", "Public page")}</a>}
          {!isStd && <a className="dt-btn" href={`/inviti/${d.id}/risposte`} target="_blank" rel="noopener"><ListChecks size={14} aria-hidden="true" />{t("Risposte", "Replies")}</a>}
        </div>
      </header>

      <section className="dt-card ordp-body">
        <dl className="dt-meta">
          <div><dt>{t("Cliente", "Customer")}</dt><dd>{d.name || "—"} · {d.email}</dd></div>
          <div><dt>{t("Pagamento", "Payment")}</dt><dd>{d.status === "paid" ? t("Pagato", "Paid") : t("Bozza", "Draft")}</dd></div>
          <div><dt>{t("Template", "Template")}</dt><dd>{d.theme ?? "—"}</dd></div>
          <div><dt>{t("Modello", "Model")}</dt><dd>{d.model ?? "—"}</dd></div>
          <div><dt>{t("Visite", "Visits")}</dt><dd>{d.views}</dd></div>
          {!isStd && <div><dt>{t("Risposte", "Replies")}</dt><dd>{d.rsvps.length}</dd></div>}
          <div><dt>{t("Ultima modifica", "Last edit")}</dt><dd>{ago(d.last_edit_at, en)}</dd></div>
          <div><dt>{t("Pubblicazioni", "Publications")}</dt><dd>{live ? `${d.edit_count}${d.last_published_at ? ` · ${t("ultima", "last")} ${ago(d.last_published_at, en)}` : ""}` : t("mai", "never")}</dd></div>
          <div><dt>{t("Wizard iniziale", "Setup wizard")}</dt><dd>{d.planner?.setupDone ? t("Completato", "Done") : t("Non completato", "Not done")}</dd></div>
          <div><dt>BeSpoke AI</dt><dd>{t(`${Math.max(0, d.assistant_limit - d.assistant_calls)} rimaste su ${d.assistant_limit}`, `${Math.max(0, d.assistant_limit - d.assistant_calls)} left of ${d.assistant_limit}`)}</dd></div>
          <div><dt>ID</dt><dd><code>{d.id}</code></dd></div>
        </dl>
        <div className="dt-acts">
          <button type="button" className="dt-btn" disabled={busy} onClick={() => setCalls(0)}>{t("Azzera richieste AI", "Reset AI requests")}</button>
          <button type="button" className="dt-btn" disabled={busy} onClick={() => setCalls(d.assistant_limit)}>{t("Esaurisci richieste AI", "Use up AI requests")}</button>
        </div>
      </section>

      <div className="cu2-two">
        <section className="dt-card">
          <h3 className="dt-h">{t("Cronologia delle modifiche", "Edit history")} <i>{d.sessions.length}</i></h3>
          {d.sessions.length === 0 ? <p className="dt-empty">{t("Nessuna modifica registrata.", "No edits recorded.")}</p> : (
            <div className="dt-acc">
              {d.sessions.map((s, i) => (
                <details key={i}>
                  <summary>
                    <span className="dt-acc-when">{fmtDate(s.start)}, {fmtTime(s.start)}{s.end !== s.start ? `–${fmtTime(s.end)}` : ""}</span>
                    <span className="dt-acc-sum">{s.sections.length ? t(`${s.sections.length} ${s.sections.length === 1 ? "sezione" : "sezioni"}`, `${s.sections.length} ${s.sections.length === 1 ? "section" : "sections"}`) : "—"}</span>
                    {s.published ? <span className="dt-st is-yes">{t("pubblicato", "published")}</span> : <span className="dt-muted">{s.saves} {t(s.saves === 1 ? "salvataggio" : "salvataggi", s.saves === 1 ? "save" : "saves")}</span>}
                    <ChevronDown size={14} className="dt-acc-chev" aria-hidden="true" />
                  </summary>
                  <div className="dt-acc-body">
                    <dl className="dt-meta">
                      <div><dt>{t("Inizio", "Start")}</dt><dd>{fmtDate(s.start)}, {fmtTime(s.start)}</dd></div>
                      <div><dt>{t("Fine", "End")}</dt><dd>{fmtDate(s.end)}, {fmtTime(s.end)}</dd></div>
                      <div><dt>{t("Salvataggi", "Saves")}</dt><dd>{s.saves}</dd></div>
                      <div><dt>{t("Pubblicato", "Published")}</dt><dd>{s.published ? t("sì", "yes") : t("no", "no")}</dd></div>
                    </dl>
                    <p className="dt-acc-label">{t("Sezioni modificate", "Sections edited")}</p>
                    <div className="dt-chiplist">{s.sections.length ? s.sections.map((x) => <span key={x} className="dt-tag">{x}</span>) : <span className="dt-muted">—</span>}</div>
                  </div>
                </details>
              ))}
            </div>
          )}
        </section>
        <div className="dt-page">
          <section className="dt-card">
            <h3 className="dt-h">{t("Pagamenti", "Payments")} <i>{d.orders.length}</i></h3>
            {d.orders.length === 0 ? <p className="dt-empty">{t("Nessun ordine collegato.", "No linked orders.")}</p> : (
              <table className="dt-table dt-mini"><tbody>
                {d.orders.map((o) => <tr key={o.id}><td className="c-when">{fmtDate(o.created_at)}</td><td><b>{fmtEur(o.amount_cents, o.currency)}</b><small className="dt-wrap">{o.id}</small></td><td className="dt-muted">{o.source} · {o.status}</td></tr>)}
              </tbody></table>
            )}
          </section>
          {!isStd && (
            <section className="dt-card">
              <h3 className="dt-h">{t("Risposte", "Replies")} <i>{d.rsvps.length}</i></h3>
              {d.rsvps.length === 0 ? <p className="dt-empty">{t("Nessuna risposta.", "No replies.")}</p> : (
                <div className="dt-acc">
                  {d.rsvps.map((r) => {
                    const entries = Object.entries(r.answers);
                    const who = String(r.answers.name ?? r.answers.nome ?? entries[0]?.[1] ?? "—");
                    const yes = r.answers.attending;
                    return (
                      <details key={r.id}>
                        <summary>
                          <span className="dt-acc-when">{fmtDate(r.created_at)}, {fmtTime(r.created_at)}</span>
                          <span className="dt-acc-sum"><b>{who}</b></span>
                          {yes === true ? <span className="dt-st is-yes">{t("Ci sarà", "Attending")}</span> : yes === false ? <span className="dt-st is-muted">{t("Non ci sarà", "Not attending")}</span> : null}
                          <ChevronDown size={14} className="dt-acc-chev" aria-hidden="true" />
                        </summary>
                        <div className="dt-acc-body">
                          <dl className="dt-meta is-full">
                            {entries.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}</dd></div>)}
                          </dl>
                        </div>
                      </details>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      <section className="dt-card dt-danger">
        <h3 className="dt-h">{t("Elimina", "Delete")}</h3>
        <div className="ordp-body">
          <p className="dt-note">{t("Rimuove l'invito, le risposte e le foto che nessun altro invito usa. Gli ordini restano nel registro. Non si annulla.", "Removes the invitation, the replies and photos no other invitation uses. Orders stay in the log. This can't be undone.")}</p>
          <label className="dt-confirm">{t("Scrivi", "Type")} <code>{d.slug}</code> {t("per confermare", "to confirm")}<input className="dt-select" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>
          <button type="button" className="dt-btn is-danger" disabled={busy || confirm !== d.slug} onClick={remove}><Trash2 size={14} aria-hidden="true" />{t("Elimina definitivamente", "Delete permanently")}</button>
        </div>
      </section>
    </div>
  );
}
