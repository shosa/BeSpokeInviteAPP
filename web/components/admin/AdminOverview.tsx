"use client";

import { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { useLang } from "@/lib/lang";
import { fmtEuro } from "./format";
import { ProductChips, type EventRow } from "./AdminEvents";
import type { Go, Tab } from "./types";

// Panoramica: numeri del periodo, imbuto dall'acquisto all'evento, cose da fare oggi, prossimi eventi e chi è nel
// builder adesso. Si aggiorna ogni 30 secondi finché è aperta.
type Dashboard = {
  days: number;
  kpis: { newEvents: number; newEventsPrev: number; pending: number; pendingOld: number; published: number; publishes: number; activated: number; photos: number; photoAlbums: number; spentCents: number };
  funnel: { label: string; n: number }[];
  todo: { kind: "pending-old" | "soon-noalbum" | "done-week" | "idle" | "shopify-planner" | "mail-failed"; count: number; view?: string; tab?: string }[];
  upcoming: EventRow[];
  editing: { id: string; title: string | null; user_id: string; name: string; email: string; editor_seen_at: string }[];
};
const FUNNEL_EN: Record<string, string> = { Acquistati: "Purchased", Attivati: "Activated", "Invito pubblicato": "Invitation published", "Album attivato": "Album activated", "Ricarica AI comprata": "AI top-up bought" };

export function AdminOverview({ go }: { go: Go }) {
  const en = useLang() === "en";
  const t = (it: string, eng: string) => (en ? eng : it);
  const [days, setDays] = useState(30);
  const [d, setD] = useState<Dashboard | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const load = () => fetch(`/api/admin/dashboard?days=${days}`).then((r) => (r.ok ? r.json() : Promise.reject())).then(setD).catch(() => setFailed(true));
    void load();
    const id = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 30_000);
    return () => clearInterval(id);
  }, [days]);

  if (failed) return <p className="form-error">{t("Panoramica non disponibile.", "Overview not available.")}</p>;
  if (!d) return <p className="hint">{t("Caricamento…", "Loading…")}</p>;
  const k = d.kpis;
  const period = days === 7 ? t("7 giorni", "7 days") : days === 30 ? t("30 giorni", "30 days") : t("12 mesi", "12 months");
  const diff = k.newEvents - k.newEventsPrev;
  const kpis: { label: string; value: string; trend: string; tone: "up" | "warn" | "soft"; act: () => void }[] = [
    { label: t("Nuovi eventi", "New events"), value: String(k.newEvents), trend: diff === 0 ? t("come il periodo prima", "same as the period before") : t(`${diff > 0 ? "+" : ""}${diff} sul periodo prima`, `${diff > 0 ? "+" : ""}${diff} on the period before`), tone: diff > 0 ? "up" : "soft", act: () => go("eventi") },
    { label: t("Acquisti da attivare", "Purchases to activate"), value: String(k.pending), trend: k.pendingOld ? t(`${k.pendingOld} da più di 7 giorni`, `${k.pendingOld} for over 7 days`) : t("nessuno in ritardo", "none overdue"), tone: k.pendingOld ? "warn" : "soft", act: () => go("eventi", { view: "pending" }) },
    { label: t("Inviti pubblicati", "Invitations published"), value: String(k.published), trend: k.activated ? t(`${Math.round((k.published / Math.max(1, k.activated)) * 100)}% degli attivati`, `${Math.round((k.published / Math.max(1, k.activated)) * 100)}% of activated`) : t(`${k.publishes} pubblicazioni`, `${k.publishes} publishes`), tone: "soft", act: () => go("inviti") },
    { label: t("Foto caricate dagli ospiti", "Photos uploaded by guests"), value: k.photos.toLocaleString(en ? "en-GB" : "it-IT"), trend: k.photoAlbums === 1 ? t("in 1 album", "in 1 album") : t(`in ${k.photoAlbums} album`, `in ${k.photoAlbums} albums`), tone: "soft", act: () => go("album") },
    { label: t("Incassato", "Revenue"), value: fmtEuro(k.spentCents), trend: t("dai nuovi eventi del periodo", "from the period's new events"), tone: "soft", act: () => go("ordini") },
  ];
  const top = Math.max(1, ...d.funnel.map((f) => f.n));
  const todo = (x: Dashboard["todo"][number]): { dot: string; title: string; detail: string } => {
    switch (x.kind) {
      case "pending-old": return { dot: "amber", title: t("Acquisti non attivati da 7 giorni", "Purchases not activated for 7 days"), detail: t("mandare il promemoria con il link di accesso", "send the reminder with the sign-in link") };
      case "soon-noalbum": return { dot: "blue", title: t("Eventi entro 30 giorni senza album", "Events within 30 days without an album"), detail: t("proporre l'album e il QR da stampare", "suggest the album and the printable QR") };
      case "done-week": return { dot: "violet", title: t("Eventi conclusi questa settimana", "Events that ended this week"), detail: t("chiedere una recensione", "ask for a review") };
      case "idle": return { dot: "red", title: t("Clienti fermi nel builder", "Customers idle in the builder"), detail: t("nessuna modifica da 14 giorni", "no changes for 14 days") };
      case "shopify-planner": return { dot: "red", title: t("ID del prodotto planner mancante", "Planner product ID missing"), detail: t("gli acquisti del planner dal negozio non vengono riconosciuti", "planner purchases from the shop aren't recognised") };
      case "mail-failed": return { dot: "red", title: t("Ultima email non consegnata", "Last email not delivered"), detail: t("controlla le impostazioni email", "check the email settings") };
    }
  };

  return (
    <div className="ov2">
      <div className="ov2-bar">
        <div className="ov2-period" role="group" aria-label={t("Periodo", "Period")}>
          {[7, 30, 365].map((n) => <button key={n} type="button" aria-pressed={days === n} onClick={() => setDays(n)}>{n === 7 ? t("7 giorni", "7 days") : n === 30 ? t("30 giorni", "30 days") : t("12 mesi", "12 months")}</button>)}
        </div>
      </div>

      <section className="ov2-kpis" aria-label={t("Numeri del periodo", "Numbers for the period")}>
        {kpis.map((x) => (
          <button key={x.label} type="button" className="ov2-kpi" onClick={x.act}>
            <span>{x.label}</span>
            <b>{x.value}</b>
            <small className={`is-${x.tone}`}>{x.trend}</small>
          </button>
        ))}
      </section>

      <div className="ov2-row">
        <section className="dt-card ov2-card">
          <h2>{t("Dall'acquisto all'evento", "From purchase to event")}</h2>
          <p className="dt-note">{t(`Dove si fermano i clienti, ultimi ${period}.`, `Where customers stop, last ${period}.`)}</p>
          <ul className="ov2-funnel">
            {d.funnel.map((f, i) => (
              <li key={f.label}>
                <span>{en ? FUNNEL_EN[f.label] ?? f.label : f.label}</span>
                <span className="ov2-track"><i style={{ width: `${(f.n / top) * 100}%`, opacity: 1 - i * 0.15 }} /></span>
                <b>{f.n}</b>
                <small>{d.funnel[0].n ? `${Math.round((f.n / d.funnel[0].n) * 100)}%` : "—"}</small>
              </li>
            ))}
          </ul>
        </section>

        <section className="dt-card ov2-card">
          <div className="ov2-card-head"><h2>{t("Da fare oggi", "To do today")}</h2><button type="button" className="dt-link" onClick={() => go("eventi")}>{t("Tutti gli eventi", "All events")}</button></div>
          {d.todo.length === 0 ? <p className="ov2-clear"><CheckCircle2 size={18} aria-hidden="true" />{t("Niente in sospeso. Tutto in ordine.", "Nothing pending. All in order.")}</p> : (
            <ul className="ov2-todo">
              {d.todo.map((x) => {
                const v = todo(x);
                return (
                  <li key={x.kind}>
                    <button type="button" onClick={() => (x.view ? go("eventi", { view: x.view }) : go((x.tab ?? "panoramica") as Tab))}>
                      <i className={`is-${v.dot}`} aria-hidden="true" />
                      <span><b>{v.title}</b><small>{v.detail}</small></span>
                      {x.kind !== "shopify-planner" && x.kind !== "mail-failed" && <em>{x.count}</em>}
                      <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {d.editing.length > 0 && (
        <section className="dt-card ov2-card">
          <div className="ov2-card-head"><h2><span className="ov-live-dot" aria-hidden="true" />{t("Adesso nel builder", "In the builder now")}</h2></div>
          <ul className="ov2-editing">
            {d.editing.map((x) => (
              <li key={x.id}><button type="button" onClick={() => go("inviti", { invitationId: x.id })}><b>{x.title || t("Senza titolo", "Untitled")}</b><small>{x.name || x.email}</small></button></li>
            ))}
          </ul>
        </section>
      )}

      <section className="dt-card">
        <div className="ov2-card-head is-pad"><h2>{t("Prossimi eventi", "Upcoming events")}</h2><button type="button" className="dt-link" onClick={() => go("eventi", { view: "next60" })}>{t("Tutti gli eventi →", "All events →")}</button></div>
        {d.upcoming.length === 0 ? <p className="dt-empty">{t("Nessun evento in programma.", "No upcoming events.")}</p> : (
          <div className="ev-scroll">
            <table className="dt-table ov2-up">
              <thead><tr><th className="c-date">{t("Quando", "When")}</th><th>{t("Evento", "Event")}</th><th className="hide-sm">{t("Cliente", "Customer")}</th><th className="c-num">{t("Confermati", "Confirmed")}</th><th className="c-prods hide-sm">{t("Prodotti", "Products")}</th></tr></thead>
              <tbody>
                {d.upcoming.map((e) => (
                  <tr key={e.key} tabIndex={0} onClick={() => go("eventi", { eventKey: e.key })} onKeyDown={(x) => { if (x.key === "Enter") go("eventi", { eventKey: e.key }); }}>
                    <td className="c-date">{new Date(`${e.date}T12:00:00`).toLocaleDateString(en ? "en-GB" : "it-IT", { weekday: "short", day: "numeric", month: "short" })}</td>
                    <td><b>{e.title || t("Senza titolo", "Untitled")}</b>{e.venue ? <small>{e.venue}</small> : null}</td>
                    <td className="hide-sm">{e.customer.name || e.customer.email}</td>
                    <td className="c-num">{e.rsvps ? `${e.people} · ${e.rsvps} ${t("risp.", "repl.")}` : "—"}</td>
                    <td className="c-prods hide-sm"><ProductChips p={e.products} en={en} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
