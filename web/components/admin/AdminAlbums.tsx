"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Check, EyeOff, ExternalLink, Infinity as InfinityIcon, LayoutDashboard, QrCode, Search, Trash2 } from "lucide-react";
import { useT } from "@/lib/lang";
import { askConfirm, askText } from "./dialog";
import { fmtDate, fmtShort } from "./format";
import type { Go } from "./types";
import { useCrumbs } from "./crumbs";

type Row = { pro?: boolean;
  id: string; slug: string; url: string; title: string; event_date: string | null; photo_limit: number; uploads_open: boolean; guest_gallery: boolean; created_at: string;
  user_id: string; email: string; name: string; photos: number; guests: number; bytes: number; last_upload: string | null; invitation_id: string | null; planner_id: string | null;
};
type Detail = {
  id: string; slug: string; url: string; title: string; eventDate: string | null; venue: string; eventType: string;
  uploadsOpen: boolean; guestGallery: boolean; photoLimit: number; createdAt: string;
  settings: { welcome: string; accent: string; printMessage: string; cover: string | null };
  user: { id: string; email: string; name: string };
  stats: { photos: number; hidden: number; guests: number; bytes: number; lastUpload: string | null };
  invitation: { id: string; title: string; url: string | null } | null;
  planner: { id: string; title: string } | null;
  orders: { id: string; source: string; amountCents: number; createdAt: string }[];
};
type Photo = { id: string; guestName: string; hidden: boolean; createdAt: string; url: string; thumb: string; bytes: number };
type Guest = { key: string; name: string; photos: number; last: string };

const fmtBytes = (n: number) => (!n ? "—" : n < 1024 ** 3 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);

// Album fotografici dei clienti: tabella compatta; un clic apre la pagina dell'album (/admin/album/<id>).
export function AdminAlbums({ go, openId, onOpen }: { go: Go; openId?: string; onOpen: (id: string | undefined) => void }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const load = (query = q) => fetch(`/api/admin/albums${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ""}`).then((r) => (r.ok ? r.json() : [])).then(setRows).catch(() => setRows([]));
  useEffect(() => {
    if (openId) return;
    const id = setTimeout(() => void load(q), 250);
    return () => clearTimeout(id);
  }, [q, openId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (openId) return <AlbumPage id={openId} go={go} onBack={() => onOpen(undefined)} />;

  return (
    <div className="dt-page">
      <div className="dt-bar">
        <span />
        <div className="dt-tools">
          <label className="dt-search"><Search size={14} aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Cerca evento, cliente o link…", "Search event, customer or link…")} aria-label={t("Cerca album", "Search albums")} /></label>
        </div>
      </div>
      <div className="dt-card">
        <div className="dt-count">{rows ? `${rows.length} album` : t("Caricamento…", "Loading…")}</div>
        {rows && rows.length === 0 ? <p className="dt-empty">{t("Nessun album fotografico.", "No photo albums.")}</p> : rows && (
          <table className="dt-table dt-albums">
            <thead>
              <tr>
                <th>{t("Evento", "Event")}</th>
                <th className="hide-sm">{t("Cliente", "Customer")}</th>
                <th className="c-num">{t("Foto", "Photos")}</th>
                <th className="c-num hide-sm">{t("Ospiti", "Guests")}</th>
                <th className="c-num hide-md">{t("Spazio", "Storage")}</th>
                <th className="c-st hide-sm">{t("Caricamento", "Uploads")}</th>
                <th className="c-date hide-md">{t("Creato", "Created")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} onClick={() => onOpen(r.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") onOpen(r.id); }}>
                  <td><b>{r.title || t("Senza titolo", "Untitled")}</b><small>{[r.event_date, r.invitation_id ? t("collegato a un invito", "linked to an invitation") : r.planner_id ? t("collegato a un planner", "linked to a planner") : null].filter(Boolean).join(" · ") || "—"}</small></td>
                  <td className="hide-sm"><b>{r.name || r.email}{r.pro && <em className="dt-pro" title="Studio Pro (wedding planner)">PRO</em>}</b>{r.name ? <small>{r.email}</small> : null}</td>
                  <td className="c-num">{r.photos} / {r.photo_limit ? r.photo_limit : <InfinityIcon size={13} aria-label={t("illimitato", "unlimited")} />}</td>
                  <td className="c-num hide-sm">{r.guests}</td>
                  <td className="c-num hide-md">{fmtBytes(r.bytes)}</td>
                  <td className="c-st hide-sm"><span className={`dt-st is-${r.uploads_open ? "yes" : "muted"}`}>{r.uploads_open ? t("Aperto", "Open") : t("Chiuso", "Closed")}</span></td>
                  <td className="c-date hide-md">{fmtShort(r.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// Pagina di un album: dati, impostazioni della console (tetto, caricamento), acquisto, foto (con eliminazione) ed
// eliminazione dell'album intero.
function AlbumPage({ id, go, onBack }: { id: string; go: Go; onBack: () => void }) {
  const t = useT();
  const [d, setD] = useState<Detail | null | undefined>(undefined);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [purchase, setPurchase] = useState<"keep" | "remove">("keep");

  const loadDetail = () => fetch(`/api/admin/albums/${id}`).then((r) => (r.ok ? r.json() : null)).then(setD).catch(() => setD(null));
  async function loadPhotos(offset = 0) {
    const r = await fetch(`/api/albums/${id}/photos?offset=${offset}`);
    if (!r.ok) return;
    const out = (await r.json()) as { photos: Photo[]; hasMore: boolean; guests?: Guest[] };
    setPhotos((list) => (offset ? [...list, ...out.photos] : out.photos));
    setHasMore(out.hasMore);
    if (out.guests) setGuests(out.guests);
  }
  useEffect(() => {
    void loadDetail();
    void loadPhotos(0);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useCrumbs(d ? [{ label: d.user.name || d.user.email, go: () => go("clienti", { userId: d.user.id }) }, { label: d.title || t("Senza titolo", "Untitled") }] : null);
  const back = <button type="button" className="dt-back" onClick={onBack}><ArrowLeft size={15} aria-hidden="true" />{t("Tutti gli album", "All albums")}</button>;
  if (d === null) return <div className="dt-page">{back}<div className="dt-card"><p className="dt-empty">{t("Album non trovato.", "Album not found.")}</p></div></div>;
  if (!d) return <div className="dt-page">{back}<p className="hint">{t("Caricamento…", "Loading…")}</p></div>;

  async function patch(body: Record<string, unknown>, ok: string) {
    const res = await fetch(`/api/admin/albums/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const out = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return toast.error(out.error ?? t("Operazione non riuscita", "Something went wrong"));
    toast.success(ok);
    void loadDetail();
  }
  async function editLimit() {
    const v = await askText({
      title: t("Tetto di foto", "Photo limit"), message: t("Quante foto possono caricare gli ospiti di questo album. 0 = illimitato.", "How many photos this album's guests can upload. 0 = unlimited."),
      initial: String(d!.photoLimit), type: "number", inputMode: "numeric", confirmLabel: t("Salva", "Save"),
      validate: (x) => (Number.isInteger(Number(x.trim())) && Number(x.trim()) >= 0 && x.trim() !== "" ? null : t("Scrivi un numero intero, 0 per illimitato", "Write a whole number, 0 for unlimited")),
    });
    if (v === null) return;
    const n = Number(v.trim());
    void patch({ photoLimit: n }, n === 0 ? t("Album senza limiti di foto.", "Album with no photo limit.") : t(`Tetto portato a ${n} foto.`, `Limit set to ${n} photos.`));
  }
  async function deletePhotos() {
    if (!sel.size || !(await askConfirm({ title: t(`Eliminare ${sel.size} foto?`, `Delete ${sel.size} photos?`), message: t("Le foto e i loro file vanno via per sempre: non si annulla.", "The photos and their files are removed for good: this can't be undone."), confirmLabel: t("Elimina", "Delete"), danger: true }))) return;
    setBusy(true);
    const res = await fetch(`/api/albums/${id}/photos/delete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [...sel] }) });
    setBusy(false);
    if (!res.ok) return toast.error(t("Eliminazione non riuscita", "Delete failed"));
    const out = (await res.json()) as { deleted: number };
    toast.success(t(`${out.deleted} foto eliminate.`, `${out.deleted} photos deleted.`));
    setSel(new Set());
    void loadPhotos(0);
    void loadDetail();
  }
  async function removeAlbum() {
    setBusy(true);
    const res = await fetch(`/api/admin/albums/${id}?confirm=${encodeURIComponent(d!.slug)}&purchase=${purchase}`, { method: "DELETE" });
    const out = (await res.json().catch(() => ({}))) as { error?: string; photos?: number; removedOrders?: number };
    setBusy(false);
    if (!res.ok) return toast.error(out.error ?? t("Eliminazione non riuscita", "Delete failed"));
    toast.success(t(
      `Album eliminato con ${out.photos ?? 0} foto${out.removedOrders ? " e il suo acquisto" : ""}.`,
      `Album deleted with ${out.photos ?? 0} photos${out.removedOrders ? " and its purchase" : ""}.`,
    ));
    onBack();
  }
  const toggle = (pid: string) => setSel((s) => { const n = new Set(s); if (n.has(pid)) n.delete(pid); else n.add(pid); return n; });
  const limitLabel = d.photoLimit ? `${d.stats.photos} / ${d.photoLimit}` : `${d.stats.photos} / ∞`;

  return (
    <div className="dt-page ordp">
      {back}
      <header className="dt-card ordp-head">
        <div className="ordp-id">
          <small>Album · {d.eventDate ?? t("data da definire", "date to be set")}{d.venue ? ` · ${d.venue}` : ""} · {t("creato il", "created")} {fmtDate(d.createdAt)}</small>
          <h2>{d.title || t("Senza titolo", "Untitled")}</h2>
          <div className="ordp-tags">
            <button type="button" className="dt-link" onClick={() => go("clienti", { userId: d.user.id })}>{d.user.name || d.user.email}</button>
            <span className={`dt-st is-${d.uploadsOpen ? "yes" : "muted"}`}>{d.uploadsOpen ? t("Caricamento aperto", "Uploads open") : t("Caricamento chiuso", "Uploads closed")}</span>
          </div>
        </div>
        <div className="dt-acts ordp-acts">
          <a className="dt-btn is-primary" href={`/album/${d.id}`} target="_blank" rel="noopener"><LayoutDashboard size={14} aria-hidden="true" />{t("Apri il cruscotto", "Open the dashboard")}</a>
          <a className="dt-btn" href={d.url} target="_blank" rel="noopener"><QrCode size={14} aria-hidden="true" />{t("Pagina degli ospiti", "Guest page")}</a>
          {d.invitation && <button type="button" className="dt-btn" onClick={() => go("inviti", { invitationId: d.invitation!.id })}>{t("Invito collegato", "Linked invitation")}</button>}
          {d.planner && <a className="dt-btn" href={`/admin/planners/${d.planner.id}`}>{t("Planner collegato", "Linked planner")}</a>}
        </div>
      </header>

      <section className="dt-card ordp-body">
        <dl className="dt-meta">
          <div><dt>{t("Cliente", "Customer")}</dt><dd>{d.user.name || "—"} · {d.user.email}</dd></div>
          <div><dt>{t("Foto", "Photos")}</dt><dd>{limitLabel}{d.stats.hidden ? ` · ${d.stats.hidden} ${t("nascoste", "hidden")}` : ""} · <button type="button" className="dt-link" onClick={editLimit}>{t("cambia tetto", "change limit")}</button></dd></div>
          <div><dt>{t("Ospiti che hanno caricato", "Guests who uploaded")}</dt><dd>{d.stats.guests}</dd></div>
          <div><dt>{t("Spazio", "Storage")}</dt><dd>{fmtBytes(d.stats.bytes)}</dd></div>
          <div><dt>{t("Ultimo caricamento", "Last upload")}</dt><dd>{d.stats.lastUpload ? fmtDate(d.stats.lastUpload) : "—"}</dd></div>
          <div><dt>{t("Caricamento", "Uploads")}</dt><dd>{d.uploadsOpen ? t("aperto", "open") : t("chiuso", "closed")} · <button type="button" className="dt-link" onClick={() => patch({ uploadsOpen: !d.uploadsOpen }, d.uploadsOpen ? t("Caricamento chiuso.", "Uploads closed.") : t("Caricamento aperto.", "Uploads open."))}>{d.uploadsOpen ? t("chiudi", "close") : t("apri", "open")}</button></dd></div>
          <div><dt>{t("Galleria per gli ospiti", "Guest gallery")}</dt><dd>{d.guestGallery ? t("visibile", "visible") : t("nascosta", "hidden")}</dd></div>
          <div><dt>{t("Collegato a", "Linked to")}</dt><dd>{d.invitation ? `${t("invito", "invitation")} · ${d.invitation.title || t("senza titolo", "untitled")}` : d.planner ? `planner · ${d.planner.title || t("senza titolo", "untitled")}` : t("dati scritti a mano", "details written by hand")}</dd></div>
          <div><dt>{t("Acquisto", "Purchase")}</dt><dd>{d.orders.length ? d.orders.map((o, i) => <span key={o.id}>{i > 0 && ", "}<a href={`/admin/ordini/${encodeURIComponent(o.id)}`}>{o.id}</a></span>) : t("nessuno (assegnato dalla console)", "none (granted from the console)")}</dd></div>
          <div><dt>{t("Link degli ospiti", "Guest link")}</dt><dd><a href={d.url} target="_blank" rel="noopener">{d.url.replace(/^https?:\/\//, "")}</a></dd></div>
          <div><dt>ID</dt><dd><code>{d.id}</code></dd></div>
        </dl>
        {d.settings.welcome && <p className="dt-note alb-adm-welcome">«{d.settings.welcome}»</p>}
      </section>

      <section className="dt-card">
        <h3 className="dt-h">{t("Foto", "Photos")} <i>{d.stats.photos}</i></h3>
        <div className="ordp-body">
          {guests.length > 0 && (
            <p className="dt-note">{guests.slice(0, 12).map((g) => `${g.name || t("Ospite", "Guest")} (${g.photos})`).join(" · ")}{guests.length > 12 ? ` · +${guests.length - 12}` : ""}</p>
          )}
          {photos.length === 0 ? <p className="dt-empty">{t("Nessuna foto caricata.", "No photos uploaded.")}</p> : (
            <>
              <div className="alb-adm-bar">
                <span className="dt-note">{sel.size ? t(`${sel.size} selezionate`, `${sel.size} selected`) : t("Tocca le foto per selezionarle", "Tap photos to select them")}</span>
                {sel.size > 0 && <button type="button" className="dt-btn" onClick={() => setSel(new Set())}>{t("Deseleziona", "Clear")}</button>}
                <button type="button" className="dt-btn is-danger" disabled={busy || !sel.size} onClick={deletePhotos}><Trash2 size={14} aria-hidden="true" />{t("Elimina selezionate", "Delete selected")}</button>
              </div>
              <ul className="alb-adm-grid">
                {photos.map((p) => (
                  <li key={p.id} className={sel.has(p.id) ? "is-sel" : undefined}>
                    <button type="button" onClick={() => toggle(p.id)} aria-pressed={sel.has(p.id)} aria-label={t(`Foto di ${p.guestName || "un ospite"}`, `Photo by ${p.guestName || "a guest"}`)}>
                      <img src={p.thumb} alt="" loading="lazy" />
                      {sel.has(p.id) && <span className="alb-adm-check"><Check size={14} aria-hidden="true" /></span>}
                      {p.hidden && <span className="alb-adm-hidden" title={t("Nascosta agli ospiti", "Hidden from guests")}><EyeOff size={12} aria-hidden="true" /></span>}
                    </button>
                    <a className="alb-adm-open" href={p.url} target="_blank" rel="noopener" title={t("Apri la foto", "Open the photo")} aria-label={t("Apri la foto", "Open the photo")}><ExternalLink size={12} /></a>
                    <small>{p.guestName || "—"} · {fmtShort(p.createdAt)}</small>
                  </li>
                ))}
              </ul>
              {hasMore && <button type="button" className="dt-btn alb-adm-more" onClick={() => loadPhotos(photos.length)}>{t("Mostra altre foto", "Show more photos")}</button>}
            </>
          )}
        </div>
      </section>

      <section className="dt-card dt-danger">
        <h3 className="dt-h">{t("Elimina l'album", "Delete the album")}</h3>
        <div className="ordp-body">
          <p className="dt-note">{t(
            `Rimuove l'album, le sue ${d.stats.photos} foto (anche i file) e la pagina degli ospiti: il QR stampato smette di funzionare. Non si annulla.`,
            `Removes the album, its ${d.stats.photos} photos (files included) and the guest page: the printed QR stops working. This can't be undone.`,
          )}</p>
          {d.orders.length > 0 && (
            <div className="alb-adm-choice" role="radiogroup" aria-label={t("Acquisto", "Purchase")}>
              <label><input type="radio" name="purchase" checked={purchase === "keep"} onChange={() => setPurchase("keep")} /> {t("Lascia l'acquisto: il cliente potrà attivare di nuovo l'album", "Keep the purchase: the customer can activate the album again")}</label>
              <label><input type="radio" name="purchase" checked={purchase === "remove"} onChange={() => setPurchase("remove")} /> {t("Elimina anche l'acquisto dell'album", "Also delete the album purchase")}</label>
            </div>
          )}
          <label className="dt-confirm">{t("Scrivi", "Type")} <code>{d.slug}</code> {t("per confermare", "to confirm")}<input className="dt-select" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>
          <button type="button" className="dt-btn is-danger" disabled={busy || confirm !== d.slug} onClick={removeAlbum}><Trash2 size={14} aria-hidden="true" />{t("Elimina definitivamente", "Delete permanently")}</button>
        </div>
      </section>
    </div>
  );
}
