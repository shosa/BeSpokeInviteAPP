"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Download, Search } from "lucide-react";
import { fmtDate, fmtShort } from "./format";
import { useT } from "@/lib/lang";
import { toast } from "sonner";
import type { Go } from "./types";
import { useCrumbs } from "./crumbs";
import { CopyId } from "./CopyId";
import { csvCell } from "@inviteme/shared";

// Ordini senza importi: identificatori, cliente, invito e metadati utili per capire cosa è successo.
export type OrderDetail = {
  id: string;
  source: string;
  status: string;
  kind: string;
  created_at: string;
  status_url: string | null;
  tier: string | null;
  product?: "invitation" | "planner" | "savethedate" | "album";
  album_id?: string | null;
  plan?: "base" | "premium" | "full";
  model: string | null;
  invitation_id: string | null;
  slug: string | null;
  invitation_status: string | null;
  order_ref: string | null;
  title: string | null;
  user_id: string | null;
  email: string | null;
  user_name: string | null;
  pro?: boolean;
  planner_id?: string | null;
  manual_at?: string | null;
  owner_id?: string | null;
  edit_count?: number | null;
  assistant_calls?: number | null;
  assistant_limit?: number | null;
};

type Filter = "tutti" | "attivare" | "inviti" | "planner" | "manuali" | "prova";
const FILTERS: { id: Filter; label: string; en: string }[] = [
  { id: "tutti", label: "Tutti", en: "All" },
  { id: "attivare", label: "Da attivare", en: "To activate" },
  { id: "inviti", label: "Inviti", en: "Invitations" },
  { id: "planner", label: "Planner", en: "Planners" },
  { id: "manuali", label: "Assegnati a mano", en: "Assigned by hand" },
  { id: "prova", label: "Prova", en: "Test" },
];

// Acquisto assegnato dalla console (o a mano in passato): id «manuale-…».
const isManual = (o: OrderDetail) => o.id.startsWith("manuale-");
// Da attivare: pagato, ma il cliente non ha ancora creato l'invito o il planner.
const isPending = (o: OrderDetail) => o.status === "paid" && !o.invitation_id && !o.planner_id && !o.album_id;

// Righe dello stesso acquisto: un ordine Shopify con le sue righe («…-planner», «…-2», «…-base»), oppure gli
// acquisti assegnati a mano nello stesso momento allo stesso cliente (es. Invito VIP e il suo planner).
type Group = { key: string; items: OrderDetail[]; first: OrderDetail };
function groupKey(o: OrderDetail): string {
  const shop = o.id.match(/^(\d+)(?:-|$)/);
  if (shop) return `s:${shop[1]}`;
  if (isManual(o) && o.manual_at) return `m:${o.owner_id ?? o.user_id}:${o.manual_at}`;
  return `o:${o.id}`;
}
function groupOrders(list: OrderDetail[]): Group[] {
  const map = new Map<string, OrderDetail[]>();
  for (const o of list) { const k = groupKey(o); map.set(k, [...(map.get(k) ?? []), o]); }
  return [...map.entries()].map(([key, items]) => {
    const sorted = [...items].sort((a, b) => (a.product === "planner" ? 1 : 0) - (b.product === "planner" ? 1 : 0) || a.id.length - b.id.length);
    return { key, items: sorted, first: sorted[0]! };
  });
}
const productOf = (o: OrderDetail, t: (it: string, en: string) => string) => (o.product === "planner" ? "Planner" : o.product === "savethedate" ? "Save the date" : o.product === "album" ? t("Album fotografico", "Photo album") : o.plan === "base" ? t("Invito base", "Basic invitation") : o.plan === "premium" ? t("Invito Premium", "Premium invitation") : t("Invito VIP", "VIP invitation"));
function statusOf(g: Group, t: (it: string, en: string) => string): { label: string; cls: string } {
  const pending = g.items.filter(isPending).length;
  if (!g.items.every((o) => o.status === "paid")) return { label: t("In attesa", "Pending"), cls: "draft" };
  if (pending === 0) return { label: t("Attivato", "Activated"), cls: "yes" };
  if (pending === g.items.length) return { label: t("Da attivare", "To activate"), cls: "draft" };
  return { label: t(`${pending} di ${g.items.length} da attivare`, `${pending} of ${g.items.length} to activate`), cls: "draft" };
}

// Elenco ordini; un clic apre la pagina dell'ordine (indirizzo /admin/ordini/<id>), come la scheda di un cliente.
export function AdminOrders({ go, openId, onOpen }: { go?: Go; openId?: string; onOpen: (id: string | undefined) => void }) {
  const t = useT();
  const [rows, setRows] = useState<OrderDetail[] | null>(null);
  const [filter, setFilter] = useState<Filter>("tutti");
  const [query, setQuery] = useState("");
  
  useEffect(() => {
    fetch("/api/admin/orders").then((r) => (r.ok ? r.json() : [])).then(setRows).catch(() => setRows([]));
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rows ?? []).filter((o) => {
      if (filter === "attivare" && !isPending(o)) return false;
      if (filter === "inviti" && o.product === "planner") return false;
      if (filter === "planner" && o.product !== "planner") return false;
      if (filter === "manuali" && !isManual(o)) return false;
      if (filter === "prova" && o.source !== "local") return false;
      if (q && !`${o.id} ${o.email ?? ""} ${o.user_name ?? ""} ${o.title ?? ""} ${o.slug ?? ""} ${o.order_ref ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, filter, query]);

  const groups = useMemo(() => groupOrders(shown), [shown]);

  function exportCsv() {
    const head = t("id_ordine,data,cliente,email,invito,id_invito,fonte,stato,piano,tipo,riferimento", "order_id,date,customer,email,invitation,invitation_id,source,status,plan,kind,reference").split(",");
    const lines = shown.map((o) => [o.id, o.created_at, o.user_name ?? "", o.email ?? "", o.title ?? "", o.invitation_id ?? "", o.source, o.status, o.tier ?? "", o.kind, o.order_ref ?? ""]
      .map(csvCell).join(";"));
    const blob = new Blob([[head.join(";"), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${t("ordini", "orders")}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const counts = useMemo(() => {
    const all = rows ?? [];
    return { attivare: all.filter(isPending).length } as Partial<Record<Filter, number>>;
  }, [rows]);
  if (rows === null) return <p className="hint">{t("Caricamento…", "Loading…")}</p>;
  if (openId) {
    // Il gruppo dell'ordine si cerca in tutti gli ordini (non solo quelli filtrati), con qualunque delle sue righe.
    const g = groupOrders(rows).find((x) => x.items.some((o) => o.id === openId));
    return <OrderPage g={g} onBack={() => onOpen(undefined)} go={go} t={t} />;
  }

  return (
    <div className="dt-page">
      <div className="dt-bar">
        <div className="dt-chips" role="tablist" aria-label={t("Filtra ordini", "Filter orders")}>
          {FILTERS.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={filter === f.id ? "is-on" : ""} onClick={() => setFilter(f.id)}>
              {t(f.label, f.en)}{counts[f.id] ? <i>{counts[f.id]}</i> : null}
            </button>
          ))}
        </div>
        <div className="dt-tools">
          <label className="dt-search"><Search size={14} aria-hidden="true" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Cerca ID, email, nome, invito…", "Search ID, email, name, invitation…")} aria-label={t("Cerca ordini", "Search orders")} /></label>
          <button type="button" className="dt-btn" onClick={exportCsv} disabled={shown.length === 0}><Download size={14} aria-hidden="true" />CSV</button>
        </div>
      </div>

      <div className="dt-card">
        <div className="dt-count">{groups.length} {groups.length === 1 ? t("ordine", "order") : t("ordini", "orders")}</div>
        {groups.length === 0 ? (
          <p className="dt-empty">{rows.length === 0 ? t("Nessun ordine ancora.", "No orders yet.") : t("Nessun ordine con questi filtri.", "No orders match these filters.")}</p>
        ) : (
          <table className="dt-table dt-orders">
            <thead>
              <tr>
                <th className="c-date">{t("Data", "Date")}</th>
                <th>{t("Cliente", "Customer")}</th>
                <th className="c-prod">{t("Prodotti", "Products")}</th>
                <th className="hide-md">{t("Invito", "Invitation")}</th>
                <th className="c-src hide-sm">{t("Fonte", "Source")}</th>
                <th className="c-st">{t("Stato", "Status")}</th>
                <th className="c-id hide-md">{t("Ordine", "Order")}</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const o = g.first;
                const st = statusOf(g, t);
                const inv = g.items.find((x) => x.invitation_id);
                return (
                  <tr key={g.key} onClick={() => onOpen(g.first.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") onOpen(g.first.id); }}>
                    <td className="c-date"><time dateTime={o.created_at}>{fmtShort(o.created_at)}</time></td>
                    <td className="c-who"><b>{o.user_name || o.email || "–"}{o.pro && <em className="dt-pro" title="Studio Pro (wedding planner)">PRO</em>}</b>{o.user_name && o.email ? <small>{o.email}</small> : null}</td>
                    <td className="c-prod">{g.items.map((x) => <span key={x.id} className={`dt-tag is-${x.product ?? "invitation"}`}>{productOf(x, t)}</span>)}</td>
                    <td className="hide-md dt-ellip">{inv?.title ?? <span className="dt-muted">–</span>}</td>
                    <td className="c-src hide-sm"><span className="dt-muted">{isManual(o) ? t("A mano", "By hand") : o.source === "shopify" ? "Shopify" : t("Prova", "Test")}</span></td>
                    <td className="c-st"><span className={`dt-st is-${st.cls}`}>{st.label}</span></td>
                    <td className="c-id hide-md"><code>{o.id.replace(/-.*$/, "") || o.id}</code></td>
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

// Pagina di un ordine: intestazione (cliente, data, stato, prodotti), poi i dettagli e una scheda per prodotto.
function OrderPage({ g, onBack, go, t }: { g?: Group; onBack: () => void; go?: Go; t: (it: string, en: string) => string }) {
  const f = g?.first;
  useCrumbs(f ? [
    ...(f.user_id ? [{ label: f.user_name || f.email || "–", go: go ? () => go("clienti", { userId: f.user_id! }) : undefined }] : []),
    { label: `${t("Ordine", "Order")} ${f.id.replace(/-.*$/, "") || f.id}` },
  ] : null);
  const back = <button type="button" className="dt-back" onClick={onBack}><ArrowLeft size={15} aria-hidden="true" />{t("Tutti gli ordini", "All orders")}</button>;
  if (!g) return <div className="dt-page">{back}<div className="dt-card"><p className="dt-empty">{t("Ordine non trovato.", "Order not found.")}</p></div></div>;
  const o = g.first;
  const st = statusOf(g, t);
  return (
    <div className="dt-page ordp">
      {back}
      <header className="dt-card ordp-head">
        <div className="ordp-id">
          <small>{t("Ordine", "Order")} <CopyId value={o.id.replace(/-.*$/, "") || o.id} keep={20} /> · {fmtDate(o.created_at)} · {isManual(o) ? t("assegnato a mano", "assigned by hand") : o.source === "shopify" ? "Shopify" : t("prova", "test")}</small>
          <h2>{o.user_name || o.email || "–"}</h2>
          <div className="ordp-tags">{g.items.map((x) => <span key={x.id} className={`dt-tag is-${x.product ?? "invitation"}`}>{productOf(x, t)}</span>)}<span className={`dt-st is-${st.cls}`}>{st.label}</span></div>
        </div>
      </header>
      <section className="dt-card ordp-body">
        <GroupDetail g={g} go={go} t={t} />
      </section>
    </div>
  );
}

// Dettaglio di un acquisto: dati comuni (cliente, Shopify), poi una scheda per ogni prodotto (invito, planner) con il
// suo stato e le sue azioni. In tabella (computer) si apre sotto la riga, al telefono in un pannello.
function GroupDetail({ g, go, t }: { g: Group; go?: Go; t: (it: string, en: string) => string }) {
  const o = g.first;
  const pending = g.items.some(isPending);
  return (
    <>
      <dl className="dt-meta">
        <div><dt>{t("Cliente", "Customer")}</dt><dd>{o.user_name || "–"} · {o.email ?? "–"}</dd></div>
        <div><dt>{t("ID cliente", "Customer ID")}</dt><dd>{o.user_id ? <CopyId value={o.user_id} /> : "–"}</dd></div>
        <div><dt>{t("Creato", "Created")}</dt><dd>{fmtDate(o.created_at)}</dd></div>
        <div><dt>{t("Ordine su Shopify", "Order on Shopify")}</dt><dd>{o.status_url ? <a href={o.status_url} target="_blank" rel="noopener noreferrer">{t("Apri la pagina dell'ordine", "Open the order page")}</a> : "–"}</dd></div>
      </dl>
      <div className="dt-parts">
        {g.items.map((x) => (
          <section key={x.id} className="dt-part">
            <div className="dt-part-head">
              <b>{productOf(x, t)}</b>
              <span className={`dt-st is-${isPending(x) ? "draft" : "yes"}`}>{isPending(x) ? t("Da attivare", "To activate") : t("Attivato", "Activated")}</span>
            </div>
            <dl className="dt-meta">
              <div><dt>{t("ID riga", "Line ID")}</dt><dd><CopyId value={x.id} keep={24} /></dd></div>
              {x.product !== "planner" && x.product !== "album" && <div><dt>{t("Invito", "Invitation")}</dt><dd>{x.invitation_id ? `${x.title ?? t("senza titolo", "untitled")} · ${(x.edit_count ?? 0) >= 1 ? t("online", "live") : t("non online", "not live")}` : t("non creato", "not created")}</dd></div>}
              {x.invitation_id && x.assistant_limit != null && <div><dt>BeSpoke AI</dt><dd>{t(`${Math.max(0, x.assistant_limit - (x.assistant_calls ?? 0))} rimaste su ${x.assistant_limit}`, `${Math.max(0, x.assistant_limit - (x.assistant_calls ?? 0))} left of ${x.assistant_limit}`)}</dd></div>}
              {x.product === "album" && <div><dt>{t("Album", "Album")}</dt><dd>{x.album_id ? t("aperto", "opened") : t("non aperto", "not opened")}</dd></div>}
              {x.product === "planner" && <div><dt>Planner</dt><dd>{x.planner_id ? t("creato", "created") : t("non creato", "not created")}</dd></div>}
            </dl>
            {(x.invitation_id || x.planner_id || x.album_id) && (
              <div className="dt-acts">
                {x.invitation_id && <a className="dt-btn is-primary" href={`/admin/builder/${x.invitation_id}`} target="_blank" rel="noopener">{t("Modifica nel builder", "Edit in the builder")}</a>}
                {x.invitation_id && <a className="dt-btn" href={`/api/admin/invitations/${x.invitation_id}/view`} target="_blank" rel="noopener">{t("Anteprima invito", "Invitation preview")}</a>}
                {x.invitation_id && go && <button type="button" className="dt-btn" onClick={() => go("inviti", { invitationId: x.invitation_id! })}>{t("Dettaglio invito", "Invitation details")}</button>}
                {x.album_id && <a className="dt-btn" href={`/admin/album/${x.album_id}`}>{t("Scheda dell'album", "Album page")}</a>}
                {x.planner_id && <a className="dt-btn" href={`/admin/planner/${x.planner_id}`} target="_blank" rel="noopener">{t("Apri planner", "Open planner")}</a>}
              </div>
            )}
          </section>
        ))}
      </div>
      {o.user_id && (
        <div className="dt-acts">
          {go && <button type="button" className="dt-btn" onClick={() => go("clienti", { userId: o.user_id! })}>{t("Scheda cliente", "Customer profile")}</button>}
          {pending && <button type="button" className="dt-btn is-primary" onClick={async () => { const r = await fetch(`/api/admin/users/${o.user_id}/access-link`, { method: "POST" }); if (r.ok) toast.success(t("Link di accesso rimandato.", "Sign-in link sent again.")); else toast.error(t("Email non inviata", "Email not sent")); }}>{t("Rimanda il link", "Resend the link")}</button>}
        </div>
      )}
    </>
  );
}
