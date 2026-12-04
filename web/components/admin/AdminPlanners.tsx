"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Eye, Search } from "lucide-react";
import { useLang } from "@/lib/lang";
import { fmtDate, fmtShort } from "./format";
import type { Go } from "./types";
import { useCrumbs } from "./crumbs";

type Row = { pro?: boolean; id: string; title: string; event_date: string | null; venue: string; created_at: string; invitation_id: string | null; invitation_title: string | null; user_id: string; name: string; email: string; guests: number; tasks: number; tasks_done: number };

// Planner dei clienti: tabella compatta; un clic apre la pagina del planner (/admin/planners/<id>).
export function AdminPlanners({ go, openId, onOpen }: { go: Go; openId?: string; onOpen: (id: string | undefined) => void }) {
  const en = useLang() === "en";
  const t = (it: string, eng: string) => (en ? eng : it);
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [single, setSingle] = useState<Row | null | undefined>(undefined);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetch(`/api/admin/planners${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`).then((r) => (r.ok ? r.json() : [])).then(setRows).catch(() => setRows([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [q]);
  // Pagina aperta da un indirizzo: se il planner non è tra quelli caricati lo si cerca per ID.
  useEffect(() => {
    if (!openId || !rows || rows.some((r) => r.id === openId)) return setSingle(undefined);
    fetch(`/api/admin/planners?q=${encodeURIComponent(openId)}`).then((r) => (r.ok ? r.json() : [])).then((l: Row[]) => setSingle(l.find((x) => x.id === openId) ?? null)).catch(() => setSingle(null));
  }, [openId, rows]);

  const opened = openId ? rows?.find((r) => r.id === openId) ?? single : null;
  useCrumbs(opened ? [{ label: opened.name || opened.email, go: () => go("clienti", { userId: opened.user_id }) }, { label: opened.title || t("Senza titolo", "Untitled") }] : null);
  if (openId) {
    const p = opened;
    const back = <button type="button" className="dt-back" onClick={() => onOpen(undefined)}><ArrowLeft size={15} aria-hidden="true" />{t("Tutti i planner", "All planners")}</button>;
    if (p === null) return <div className="dt-page">{back}<div className="dt-card"><p className="dt-empty">{t("Planner non trovato.", "Planner not found.")}</p></div></div>;
    if (!p) return <div className="dt-page">{back}<p className="hint">{t("Caricamento…", "Loading…")}</p></div>;
    const pct = p.tasks ? Math.round((p.tasks_done / p.tasks) * 100) : 0;
    return (
      <div className="dt-page ordp">
        {back}
        <header className="dt-card ordp-head">
          <div className="ordp-id">
            <small>Planner · {p.event_date ?? t("data da definire", "date to be set")}{p.venue ? ` · ${p.venue}` : ""} · {t("creato il", "created")} {fmtDate(p.created_at)}</small>
            <h2>{p.title || t("Senza titolo", "Untitled")}</h2>
            <div className="ordp-tags"><button type="button" className="dt-link" onClick={() => go("clienti", { userId: p.user_id })}>{p.name || p.email}</button></div>
          </div>
          <div className="dt-acts ordp-acts">
            <a className="dt-btn is-primary" href={`/admin/planner/${p.id}`} target="_blank" rel="noopener"><Eye size={14} aria-hidden="true" />{t("Apri il planner", "Open the planner")}</a>
            {p.invitation_id && <button type="button" className="dt-btn" onClick={() => go("inviti", { invitationId: p.invitation_id! })}>{t("Invito collegato", "Linked invitation")}</button>}
          </div>
        </header>
        <section className="dt-card ordp-body">
          <dl className="dt-meta">
            <div><dt>{t("Cliente", "Customer")}</dt><dd>{p.name || "—"} · {p.email}</dd></div>
            <div><dt>{t("Data evento", "Event date")}</dt><dd>{p.event_date ?? "—"}</dd></div>
            <div><dt>{t("Luogo", "Venue")}</dt><dd>{p.venue || "—"}</dd></div>
            <div><dt>{t("Invitati", "Guests")}</dt><dd>{p.guests}</dd></div>
            <div><dt>{t("Attività", "Tasks")}</dt><dd>{p.tasks_done}/{p.tasks} ({pct}%)</dd></div>
            <div><dt>{t("Invito collegato", "Linked invitation")}</dt><dd>{p.invitation_id ? p.invitation_title || t("senza titolo", "untitled") : t("nessuno", "none")}</dd></div>
            <div><dt>ID</dt><dd><code>{p.id}</code></dd></div>
          </dl>
          <div className="dt-progress" role="img" aria-label={t(`${p.tasks_done} attività su ${p.tasks}`, `${p.tasks_done} of ${p.tasks} tasks`)}><i style={{ width: `${pct}%` }} /></div>
        </section>
      </div>
    );
  }

  return (
    <div className="dt-page">
      <div className="dt-bar">
        <span />
        <div className="dt-tools">
          <label className="dt-search"><Search size={14} aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Cerca evento, nome o email…", "Search event, name or email…")} aria-label={t("Cerca planner", "Search planners")} /></label>
        </div>
      </div>
      <div className="dt-card">
        <div className="dt-count">{rows ? `${rows.length} planner` : t("Caricamento…", "Loading…")}</div>
        {rows && rows.length === 0 ? <p className="dt-empty">{t("Nessun planner.", "No planners.")}</p> : rows && (
          <table className="dt-table dt-pls">
            <thead>
              <tr>
                <th>{t("Evento", "Event")}</th>
                <th className="hide-sm">{t("Cliente", "Customer")}</th>
                <th className="c-date">{t("Data", "Date")}</th>
                <th className="hide-md">{t("Invito collegato", "Linked invitation")}</th>
                <th className="c-num hide-sm">{t("Invitati", "Guests")}</th>
                <th className="c-prog hide-sm">{t("Attività", "Tasks")}</th>
                <th className="c-date hide-md">{t("Creato", "Created")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const pct = p.tasks ? Math.round((p.tasks_done / p.tasks) * 100) : 0;
                return (
                  <tr key={p.id} onClick={() => onOpen(p.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") onOpen(p.id); }}>
                    <td><b>{p.title || t("Senza titolo", "Untitled")}</b>{p.venue ? <small>{p.venue}</small> : null}</td>
                    <td className="hide-sm"><b>{p.name || p.email}{p.pro && <em className="dt-pro" title="Studio Pro (wedding planner)">PRO</em>}</b>{p.name ? <small>{p.email}</small> : null}</td>
                    <td className="c-date">{p.event_date ?? <span className="dt-muted">–</span>}</td>
                    <td className="hide-md dt-ellip">{p.invitation_id ? p.invitation_title || t("senza titolo", "untitled") : <span className="dt-muted">–</span>}</td>
                    <td className="c-num hide-sm">{p.guests}</td>
                    <td className="c-prog hide-sm"><span className="dt-progress is-inline"><i style={{ width: `${pct}%` }} /></span><small className="dt-prog-n">{p.tasks_done}/{p.tasks}</small></td>
                    <td className="c-date hide-md">{fmtShort(p.created_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
