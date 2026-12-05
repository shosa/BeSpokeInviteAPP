"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { toast } from "sonner";
import {
  ArrowLeft, Check, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, Eye, EyeOff, Heart, Images, LayoutDashboard, Link2, MessageCircle, Palette, Printer, Settings2, Trash2, Users, X,
} from "lucide-react";
import { EVENT_TYPES, eventPhrases, type EventType } from "@inviteme/shared";
import { DatePicker } from "@/components/ui/DatePicker";
import { uploadAlbumCover } from "./image";
import { CoverArt } from "./CoverArt";
import "./lightbox.css";
import { Switch } from "@/components/ui/Switch";

type Lang = "it" | "en";
export type AlbumData = {
  id: string; slug: string; url: string; title: string; eventDate: string | null; venue: string; eventType: string;
  uploadsOpen: boolean; guestGallery: boolean;
  settings: { welcome: string; accent: string; printMessage: string; cover: string | null; reactions?: boolean };
  stats: { photos: number; hidden: number; guests: number; bytes: number; lastUpload: string | null };
  zipParts: number;
  limits: { photos: number | null };
  papers: Record<Layout, Paper[]>;
  accents: string[];
  invitation: { id: string; title: string; url: string | null } | null;
  planner: { id: string; title: string } | null;
  linkable?: { invitations: { id: string; title: string }[]; planners: { id: string; title: string }[] };
};
type Photo = { id: string; guestName: string; guestKey: string; width: number; height: number; bytes: number; hidden: boolean; createdAt: string; url: string; thumb: string; likes?: number; notes?: number };
type Activity = {
  likes: number; notes: number;
  recent: { name: string; count: number; last: string; thumbs: string[] }[];
  top: { id: string; guestName: string; likes: number; hidden: boolean; thumb: string }[];
  leaders: { name: string; photos: number }[];
  latestNotes: { id: string; photoId: string; name: string; body: string; createdAt: string; thumb: string }[];
};
type OwnerNote = { id: string; name: string; body: string; createdAt: string };
type Guest = { key: string; name: string; photos: number; last: string };
type Layout = "flyer" | "tent" | "cards" | "labels";
type Paper = "A3" | "A4" | "A5" | "A6";
type Tab = "panoramica" | "foto" | "stampa" | "impostazioni";
const TABS: Tab[] = ["panoramica", "foto", "stampa", "impostazioni"];

const fmtBytes = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : n < 1024 ** 3 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);

// Cruscotto dell'album fotografico. Le schede (#foto, #stampa…) stanno nell'indirizzo: il tasto indietro le ripercorre.
export function AlbumDashboard({ initial, lang, fresh }: { initial: AlbumData; lang: Lang; fresh: boolean }) {
  const en = lang === "en";
  const t = useCallback((it: string, eng: string) => (en ? eng : it), [en]);
  const [a, setA] = useState(initial);
  const [tab, setTab] = useState<Tab>("panoramica");
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1) as Tab;
      setTab(TABS.includes(h) ? h : "panoramica");
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const go = (x: Tab) => {
    if (x === tab) return;
    window.location.hash = x === "panoramica" ? "" : x;
    if (x === "panoramica") history.replaceState(null, "", window.location.pathname + window.location.search);
    setTab(x);
    window.scrollTo({ top: 0 });
  };

  const dateLabel = a.eventDate ? new Intl.DateTimeFormat(en ? "en-GB" : "it-IT", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${a.eventDate}T12:00:00`)) : "";
  const limit = a.limits.photos;
  const NAV: { id: Tab; label: string; icon: typeof Images }[] = [
    { id: "panoramica", label: t("Panoramica", "Overview"), icon: LayoutDashboard },
    { id: "foto", label: t("Foto", "Photos"), icon: Images },
    { id: "stampa", label: t("Stampa il QR", "Print the QR"), icon: Printer },
    { id: "impostazioni", label: t("Impostazioni", "Settings"), icon: Settings2 },
  ];

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(a.url);
      toast.success(t("Link copiato.", "Link copied."));
    } catch {
      toast.error(t("Copia non riuscita", "Copy failed"));
    }
  }

  return (
    <main className="alb" style={{ ["--alb-accent" as string]: a.settings.accent }}>
      <a className="alb-back" href="/account#album"><ArrowLeft size={15} aria-hidden="true" />{t("La mia area", "My account")}</a>
      {/* Copertina, come la vedono gli ospiti: la foto degli sposi o l'illustrazione del tipo di evento. */}
      <header className="alb-hero">
        {a.settings.cover ? <img src={a.settings.cover} alt="" /> : <CoverArt eventType={a.eventType} className="alb-hero-art" id="hero" />}
        <div className="alb-hero-id">
          <span className={`alb-state${a.uploadsOpen ? " is-open" : ""}`}><i />{a.uploadsOpen ? t("Album aperto", "Album open") : t("Album chiuso", "Album closed")}</span>
          <h1>{a.title || t("Il vostro album", "Your album")}</h1>
          <p>{[dateLabel, a.venue].filter(Boolean).join(" · ") || t("Data e luogo da aggiungere nelle impostazioni", "Add date and venue in the settings")}</p>
        </div>
        <div className="alb-hero-acts">
          <button type="button" className="btn small" onClick={copyLink}><Copy size={15} aria-hidden="true" />{t("Copia il link", "Copy the link")}</button>
          <a className="btn small" href={a.url} target="_blank" rel="noreferrer"><ExternalLink size={15} aria-hidden="true" />{t("Pagina degli ospiti", "Guest page")}</a>
        </div>
      </header>

      <nav className="alb-tabs" aria-label={t("Sezioni dell'album", "Album sections")}>
        {NAV.map((n) => {
          const Icon = n.icon;
          return (
            <button key={n.id} type="button" className={tab === n.id ? "is-on" : ""} aria-current={tab === n.id ? "page" : undefined} onClick={() => go(n.id)}>
              <Icon size={16} aria-hidden="true" />{n.label}
              {n.id === "foto" && a.stats.photos > 0 && <i>{a.stats.photos}</i>}
            </button>
          );
        })}
      </nav>

      {tab === "panoramica" && <Overview a={a} t={t} lang={lang} fresh={fresh} limit={limit} go={go} copyLink={copyLink} onSaved={setA} />}
      {tab === "foto" && <PhotosTab a={a} t={t} lang={lang} onStats={(stats) => setA((x) => ({ ...x, stats }))} />}
      {tab === "stampa" && <PrintTab a={a} t={t} lang={lang} />}
      {tab === "impostazioni" && <SettingsTab a={a} t={t} lang={lang} onSaved={setA} />}
    </main>
  );
}

type T = (it: string, en: string) => string;

// QR della pagina degli ospiti, disegnato nel browser (SVG).
function QrImage({ url, size = 200 }: { url: string; size?: number }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    void QRCode.toString(url, { type: "svg", errorCorrectionLevel: "M", margin: 1, color: { dark: "#1b1612", light: "#ffffff" } }).then(setSvg);
  }, [url]);
  return <span className="alb-qr" style={{ width: size, height: size }} role="img" aria-label="QR" dangerouslySetInnerHTML={{ __html: svg }} />;
}

// ───────── Panoramica ─────────
function Overview({ a, t, lang, fresh, limit, go, copyLink, onSaved }: { a: AlbumData; t: T; lang: Lang; fresh: boolean; limit: number | null; go: (x: Tab) => void; copyLink: () => void; onSaved: (a: AlbumData) => void }) {
  const [busyOpen, setBusyOpen] = useState(false);
  async function setOpenUploads(v: boolean) {
    setBusyOpen(true);
    const res = await fetch(`/api/albums/${a.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uploadsOpen: v }) });
    setBusyOpen(false);
    if (!res.ok) return toast.error(t("Operazione non riuscita", "Something went wrong"));
    const out = (await res.json()) as AlbumData;
    onSaved({ ...a, ...out, linkable: a.linkable });
    toast.success(v ? t("Album aperto: gli ospiti possono aggiungere foto.", "Album open: guests can add photos.") : t("Album chiuso: gli ospiti possono solo sfogliare.", "Album closed: guests can only browse."));
  }
  const [recent, setRecent] = useState<Photo[] | null>(null);
  const [act, setAct] = useState<Activity | null>(null);
  const loadAct = useCallback(() => {
    fetch(`/api/albums/${a.id}/activity`).then((r) => (r.ok ? r.json() : null)).then((d: Activity | null) => { if (d) setAct(d); }).catch(() => {});
  }, [a.id]);
  useEffect(() => {
    fetch(`/api/albums/${a.id}/photos`).then((r) => (r.ok ? r.json() : { photos: [] })).then((d: { photos: Photo[] }) => setRecent(d.photos.slice(0, 10))).catch(() => setRecent([]));
    loadAct();
    // Novità dal vivo durante la festa: si aggiorna ogni 30 secondi finché la pagina è aperta.
    const id = setInterval(() => { if (document.visibilityState === "visible") loadAct(); }, 30_000);
    return () => clearInterval(id);
  }, [a.id, loadAct]);
  const ago = (iso: string) => {
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return t("adesso", "just now");
    if (m < 60) return t(`${m} min fa`, `${m} min ago`);
    const h = Math.round(m / 60);
    if (h < 24) return t(`${h} ${h === 1 ? "ora" : "ore"} fa`, `${h}h ago`);
    return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "it-IT", { day: "numeric", month: "short" }).format(new Date(iso));
  };
  async function dropNote(id: string) {
    if (!window.confirm(t("Togliere questa dedica?", "Remove this message?"))) return;
    const res = await fetch(`/api/albums/${a.id}/notes/${id}`, { method: "DELETE" });
    if (!res.ok) return toast.error(t("Operazione non riuscita", "Something went wrong"));
    loadAct();
  }
  const used = limit ? Math.min(100, Math.round((a.stats.photos / limit) * 100)) : 0;
  const last = a.stats.lastUpload ? new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(a.stats.lastUpload)) : "—";
  return (
    <div className="alb-grid">
      {fresh && (
        <section className="alb-card alb-welcome">
          <span className="alb-welcome-ico"><Check size={20} aria-hidden="true" /></span>
          <div>
            <h2>{t("Il vostro album è pronto", "Your album is ready")}</h2>
            <p>{t("Ora stampate il QR: segnaposto per i tavoli, una locandina all'ingresso o piccoli biglietti. Chi lo inquadra scrive il nome e carica le foto.", "Now print the QR: table cards, a poster at the entrance or small cards. Whoever scans it writes their name and uploads their photos.")}</p>
          </div>
          <button type="button" className="btn solid" onClick={() => go("stampa")}><Printer size={16} aria-hidden="true" />{t("Stampa il QR", "Print the QR")}</button>
        </section>
      )}
      <section className="alb-kpis" aria-label={t("Numeri", "Figures")}>
        <div className="alb-kpi"><b>{a.stats.photos}</b><span>{t("foto", "photos")}</span></div>
        <div className="alb-kpi"><b>{a.stats.guests}</b><span>{t("invitati", "guests")}</span></div>
        <div className="alb-kpi"><b>{act ? act.likes : "—"}</b><span>{t("mi piace", "likes")}</span></div>
      </section>

      <div className="alb-ctl">
        <section className="alb-card alb-open">
          <div className="alb-toggle">
            <span><b>{a.uploadsOpen ? t("Album aperto", "Album open") : t("Album chiuso", "Album closed")}</b><small>{a.uploadsOpen ? t("Gli invitati possono aggiungere foto", "Guests can add photos") : t("Gli invitati possono solo sfogliare", "Guests can only browse")}</small></span>
            <Switch checked={a.uploadsOpen} disabled={busyOpen} onChange={setOpenUploads} ariaLabel={t("Album aperto", "Album open")} />
          </div>
          <div className="alb-url"><Link2 size={15} aria-hidden="true" /><code>{a.url.replace(/^https?:\/\//, "")}</code><button type="button" className="alb-icon" onClick={copyLink} aria-label={t("Copia il link", "Copy the link")}><Copy size={15} /></button></div>
          <div className="alb-cap">
            <span><b>{t("Spazio dell'album", "Album capacity")}</b><small>{limit ? t(`${a.stats.photos} di ${limit} foto`, `${a.stats.photos} of ${limit} photos`) : t(`${a.stats.photos} foto, senza limite`, `${a.stats.photos} photos, no limit`)}{a.stats.bytes ? ` · ${fmtBytes(a.stats.bytes)}` : ""}</small></span>
            {limit ? <span className="alb-bar" role="img" aria-label={`${used}%`}><i style={{ width: `${used}%` }} /></span> : null}
          </div>
          <p className="alb-last">{t("Ultimo caricamento", "Last upload")}: {last}{a.stats.hidden ? t(` · ${a.stats.hidden} nascoste`, ` · ${a.stats.hidden} hidden`) : ""}</p>
        </section>
        <nav className="alb-quick" aria-label={t("Azioni rapide", "Quick actions")}>
          <button type="button" onClick={() => go("stampa")}><span className="alb-quick-qr"><QrImage url={a.url} size={44} /></span>{t("Stampa il QR", "Print the QR")}</button>
          {a.stats.photos > 0 ? <a href={`/api/albums/${a.id}/download`}><Download size={22} aria-hidden="true" />{t("Scarica lo ZIP", "Download ZIP")}</a> : <button type="button" disabled><Download size={22} aria-hidden="true" />{t("Scarica lo ZIP", "Download ZIP")}</button>}
          <button type="button" onClick={() => go("impostazioni")}><Images size={22} aria-hidden="true" />{t("Copertina", "Cover")}</button>
          <button type="button" onClick={() => go("impostazioni")}><Palette size={22} aria-hidden="true" />{t("Colore", "Colour")}</button>
        </nav>
      </div>

      {act && act.recent.length > 0 && (
        <div className="alb-live">
          <section className="alb-card">
            <div className="alb-card-head"><h2><span className="alb-live-dot" aria-hidden="true" />{t("Novità", "What's new")}</h2></div>
            <ul className="alb-feed">
              {act.recent.map((r, i) => (
                <li key={i}>
                  <span className="alb-av" aria-hidden="true">{r.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase()}</span>
                  <span><b>{r.name}</b> {r.count === 1 ? t("ha aggiunto una foto", "added a photo") : t(`ha aggiunto ${r.count} foto`, `added ${r.count} photos`)}<small>{ago(r.last)}</small></span>
                  <span className="alb-feed-th">{r.thumbs.slice(0, 2).map((u) => <img key={u} src={u} alt="" loading="lazy" />)}</span>
                </li>
              ))}
            </ul>
          </section>
          <div className="alb-live-side">
            {a.settings.reactions !== false && act.top.length > 0 && (
              <section className="alb-card">
                <div className="alb-card-head"><h2><Heart size={17} aria-hidden="true" />{t("Le più amate", "Most loved")}</h2></div>
                <div className="alb-podium">
                  {act.top.map((p) => <button key={p.id} type="button" onClick={() => go("foto")} title={p.guestName}><img src={p.thumb} alt={t(`Foto di ${p.guestName}`, `Photo by ${p.guestName}`)} loading="lazy" /><em><Heart size={11} aria-hidden="true" />{p.likes}</em></button>)}
                </div>
              </section>
            )}
            {act.leaders.length > 1 && (
              <section className="alb-card">
                <div className="alb-card-head"><h2><Users size={17} aria-hidden="true" />{t("Chi ha scattato di più", "Top photographers")}</h2></div>
                <ul className="alb-leaders">
                  {act.leaders.map((l) => <li key={l.name}><span>{l.name}</span><i style={{ width: `${(l.photos / act.leaders[0].photos) * 100}%` }} /><b>{l.photos}</b></li>)}
                </ul>
              </section>
            )}
          </div>
        </div>
      )}

      {a.settings.reactions !== false && act && act.latestNotes.length > 0 && (
        <section className="alb-card">
          <div className="alb-card-head"><h2><MessageCircle size={18} aria-hidden="true" />{t("Ultime dediche", "Latest messages")}</h2>{act.notes > act.latestNotes.length && <span className="hint">{t(`${act.notes} in tutto, le trovate anche nello ZIP`, `${act.notes} in all, also in the ZIP`)}</span>}</div>
          <ul className="alb-dediche">
            {act.latestNotes.map((n) => (
              <li key={n.id}>
                <img src={n.thumb} alt="" loading="lazy" />
                <span><q>{n.body}</q><small>{n.name} · {ago(n.createdAt)}</small></span>
                <button type="button" className="alb-icon" onClick={() => dropNote(n.id)} aria-label={t("Togli la dedica", "Remove the message")} title={t("Togli", "Remove")}><Trash2 size={15} /></button>
              </li>
            ))}
          </ul>
        </section>
      )}


      <section className="alb-card">
        <div className="alb-card-head">
          <h2><Images size={18} aria-hidden="true" />{t("Ultime foto", "Latest photos")}</h2>
          {a.stats.photos > 0 && <button type="button" className="alb-link" onClick={() => go("foto")}>{t("Vedi tutte", "See all")} →</button>}
        </div>
        {recent === null ? (
          <div className="alb-strip">{Array.from({ length: 6 }, (_, i) => <span key={i} className="alb-skel" />)}</div>
        ) : recent.length === 0 ? (
          <div className="alb-empty">
            <p><b>{t("Ancora nessuna foto.", "No photos yet.")}</b> {t("Appena gli ospiti inquadrano il QR e caricano, le vedrete comparire qui.", "As soon as guests scan the QR and upload, you'll see them here.")}</p>
            <ol className="alb-how">
              <li><span>1</span>{t("Stampate il QR", "Print the QR")}</li>
              <li><span>2</span>{t("Gli ospiti lo inquadrano e scrivono il nome", "Guests scan it and write their name")}</li>
              <li><span>3</span>{t("Le foto arrivano qui, divise per ospite", "Photos arrive here, grouped by guest")}</li>
            </ol>
          </div>
        ) : (
          <div className="alb-strip">
            {recent.map((p) => (
              <button key={p.id} type="button" className="alb-strip-item" onClick={() => go("foto")} title={p.guestName}>
                <img src={p.thumb} alt={t(`Foto di ${p.guestName}`, `Photo by ${p.guestName}`)} loading="lazy" />
              </button>
            ))}
          </div>
        )}
      </section>

      {(a.invitation || a.planner) && (
        <section className="alb-card alb-linked">
          <Link2 size={16} aria-hidden="true" />
          <span>{a.invitation ? t(`Collegato all'invito «${a.invitation.title || "senza titolo"}»`, `Linked to the invitation “${a.invitation.title || "untitled"}”`) : t(`Collegato al planner «${a.planner?.title || "senza titolo"}»`, `Linked to the planner “${a.planner?.title || "untitled"}”`)}</span>
          {a.planner && <a className="alb-link" href={`/planner/${a.planner.id}`}>{t("Apri il planner", "Open the planner")} →</a>}
          {a.invitation?.url && <a className="alb-link" href={a.invitation.url} target="_blank" rel="noreferrer">{t("Apri l'invito", "Open the invitation")} →</a>}
        </section>
      )}
    </div>
  );
}

// ───────── Foto ─────────
function PhotosTab({ a, t, lang, onStats }: { a: AlbumData; t: T; lang: Lang; onStats: (s: AlbumData["stats"]) => void }) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [guest, setGuest] = useState<string>("");
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (offset: number) => {
    setLoading(true);
    const q = new URLSearchParams({ offset: String(offset) });
    if (guest) q.set("guest", guest);
    const res = await fetch(`/api/albums/${a.id}/photos?${q}`);
    setLoading(false);
    if (!res.ok) return toast.error(t("Foto non disponibili", "Photos unavailable"));
    const d = (await res.json()) as { photos: Photo[]; hasMore: boolean; guests?: Guest[] };
    setPhotos((p) => (offset ? [...p, ...d.photos] : d.photos));
    setHasMore(d.hasMore);
    if (d.guests && !guest) setGuests(d.guests);
  }, [a.id, guest, t]);
  useEffect(() => { void load(0); setSelected(new Set()); }, [load]);

  async function refreshStats() {
    const res = await fetch(`/api/albums/${a.id}`);
    if (res.ok) onStats(((await res.json()) as AlbumData).stats);
  }
  async function setHidden(p: Photo, hidden: boolean) {
    const res = await fetch(`/api/albums/${a.id}/photos/${p.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hidden }) });
    if (!res.ok) return toast.error(t("Operazione non riuscita", "Something went wrong"));
    setPhotos((list) => list.map((x) => (x.id === p.id ? { ...x, hidden } : x)));
    void refreshStats();
  }
  async function remove(ids: string[]) {
    if (!ids.length) return;
    if (!window.confirm(ids.length === 1 ? t("Eliminare questa foto? Non si può annullare.", "Delete this photo? This can't be undone.") : t(`Eliminare ${ids.length} foto? Non si può annullare.`, `Delete ${ids.length} photos? This can't be undone.`))) return;
    setBusy(true);
    const res = await fetch(`/api/albums/${a.id}/photos/delete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
    setBusy(false);
    if (!res.ok) return toast.error(t("Eliminazione non riuscita", "Delete failed"));
    const gone = new Set(ids);
    setPhotos((list) => list.filter((x) => !gone.has(x.id)));
    setSelected(new Set());
    setOpen(null);
    toast.success(ids.length === 1 ? t("Foto eliminata.", "Photo deleted.") : t(`${ids.length} foto eliminate.`, `${ids.length} photos deleted.`));
    void refreshStats();
  }
  async function bulkHide(hidden: boolean) {
    setBusy(true);
    for (const id of selected) await fetch(`/api/albums/${a.id}/photos/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hidden }) });
    setBusy(false);
    setPhotos((list) => list.map((x) => (selected.has(x.id) ? { ...x, hidden } : x)));
    setSelected(new Set());
    void refreshStats();
  }
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const fmt = (iso: string) => new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

  return (
    <div className="alb-grid">
      <div className="alb-photobar">
        <div className="alb-chips" role="tablist" aria-label={t("Ospiti", "Guests")}>
          <button type="button" role="tab" aria-selected={!guest} className={!guest ? "is-on" : ""} onClick={() => setGuest("")}>{t("Tutti", "Everyone")}<i>{a.stats.photos}</i></button>
          {guests.map((g) => (
            <button key={g.key} type="button" role="tab" aria-selected={guest === g.key} className={guest === g.key ? "is-on" : ""} onClick={() => setGuest(g.key)}>{g.name}<i>{g.photos}</i></button>
          ))}
        </div>
        <div className="alb-acts">
          {photos.length > 0 && <button type="button" className={`btn small ${selecting ? "solid" : "outline"}`} onClick={() => { setSelecting((s) => !s); setSelected(new Set()); }}>{selecting ? t("Fine", "Done") : t("Seleziona", "Select")}</button>}
          {a.stats.photos > 0 && (a.zipParts > 1 ? (
            <details className="alb-zip">
              <summary className="btn outline small"><Download size={15} aria-hidden="true" />{t("Scarica tutto (ZIP)", "Download all (ZIP)")}</summary>
              <div>{Array.from({ length: a.zipParts }, (_, i) => <a key={i} href={`/api/albums/${a.id}/download?part=${i + 1}`}>{t(`Parte ${i + 1} di ${a.zipParts}`, `Part ${i + 1} of ${a.zipParts}`)}</a>)}</div>
            </details>
          ) : (
            <a className="btn outline small" href={`/api/albums/${a.id}/download`}><Download size={15} aria-hidden="true" />{t("Scarica tutto (ZIP)", "Download all (ZIP)")}</a>
          ))}
        </div>
      </div>

      {selecting && (
        <div className="alb-selbar" role="toolbar" aria-label={t("Foto scelte", "Selected photos")}>
          <span>{t(`${selected.size} scelte`, `${selected.size} selected`)}</span>
          <button type="button" className="alb-link" onClick={() => setSelected(new Set(photos.map((p) => p.id)))}>{t("Scegli tutte", "Select all")}</button>
          <span className="alb-selbar-gap" />
          <button type="button" className="btn outline small" disabled={!selected.size || busy} onClick={() => bulkHide(true)}><EyeOff size={15} aria-hidden="true" />{t("Nascondi", "Hide")}</button>
          <button type="button" className="btn outline small" disabled={!selected.size || busy} onClick={() => bulkHide(false)}><Eye size={15} aria-hidden="true" />{t("Mostra", "Show")}</button>
          <button type="button" className="btn small alb-danger" disabled={!selected.size || busy} onClick={() => remove([...selected])}><Trash2 size={15} aria-hidden="true" />{t("Elimina", "Delete")}</button>
        </div>
      )}

      {photos.length === 0 && !loading ? (
        <div className="alb-card alb-empty"><p><b>{t("Nessuna foto qui.", "No photos here.")}</b> {t("Quando gli ospiti caricheranno, le foto compariranno in questa pagina.", "When guests upload, photos will appear on this page.")}</p></div>
      ) : (
        <ul className="alb-photos">
          {photos.map((p, i) => (
            <li key={p.id} className={`${p.hidden ? "is-hidden" : ""}${selected.has(p.id) ? " is-sel" : ""}`}>
              <button type="button" className="alb-photo" onClick={() => (selecting ? toggle(p.id) : setOpen(i))} aria-pressed={selecting ? selected.has(p.id) : undefined} aria-label={t(`Foto di ${p.guestName}`, `Photo by ${p.guestName}`)}>
                <img src={p.thumb} alt="" loading="lazy" />
                {selecting && <span className="alb-tick" aria-hidden="true"><Check size={14} /></span>}
                {p.hidden && <span className="alb-hidden-tag"><EyeOff size={12} aria-hidden="true" />{t("Nascosta", "Hidden")}</span>}
                <span className="alb-photo-who">{p.guestName}</span>
                {((p.likes ?? 0) > 0 || (p.notes ?? 0) > 0) && <span className="alb-photo-meta">{(p.likes ?? 0) > 0 && <span><Heart size={11} aria-hidden="true" />{p.likes}</span>}{(p.notes ?? 0) > 0 && <span><MessageCircle size={11} aria-hidden="true" />{p.notes}</span>}</span>}
              </button>
            </li>
          ))}
          {loading && Array.from({ length: 8 }, (_, i) => <li key={`s${i}`}><span className="alb-skel" /></li>)}
        </ul>
      )}
      {hasMore && !loading && <button type="button" className="btn outline small alb-more" onClick={() => load(photos.length)}>{t("Carica altre foto", "Load more photos")}</button>}

      {open !== null && photos[open] && (
        <Lightbox
          photo={photos[open]}
          t={t}
          when={fmt(photos[open].createdAt)}
          onClose={() => setOpen(null)}
          onPrev={open > 0 ? () => setOpen(open - 1) : undefined}
          onNext={open < photos.length - 1 ? () => setOpen(open + 1) : undefined}
          below={(photos[open].likes ?? 0) > 0 || (photos[open].notes ?? 0) > 0 ? <OwnerNotes albumId={a.id} photo={photos[open]} t={t} onCount={(n) => setPhotos((list) => list.map((x, i) => (i === open ? { ...x, notes: n } : x)))} /> : undefined}
          actions={
            <>
              <a className="btn outline small" href={`${photos[open].url}?download=1`}><Download size={15} aria-hidden="true" />{t("Scarica", "Download")}</a>
              <button type="button" className="btn outline small" onClick={() => setHidden(photos[open], !photos[open].hidden)}>
                {photos[open].hidden ? <><Eye size={15} aria-hidden="true" />{t("Mostra agli ospiti", "Show to guests")}</> : <><EyeOff size={15} aria-hidden="true" />{t("Nascondi agli ospiti", "Hide from guests")}</>}
              </button>
              <button type="button" className="btn small alb-danger" onClick={() => remove([photos[open].id])}><Trash2 size={15} aria-hidden="true" />{t("Elimina", "Delete")}</button>
            </>
          }
        />
      )}
    </div>
  );
}

// Sotto la foto aperta, per gli sposi: quanti mi piace e le dediche, ognuna si può togliere.
function OwnerNotes({ albumId, photo, t, onCount }: { albumId: string; photo: Photo; t: T; onCount: (n: number) => void }) {
  const [notes, setNotes] = useState<OwnerNote[] | null>(null);
  useEffect(() => {
    setNotes(null);
    if (!photo.notes) { setNotes([]); return; }
    let live = true;
    fetch(`/api/albums/${albumId}/photos/${photo.id}/notes`).then((r) => (r.ok ? r.json() : { notes: [] })).then((d: { notes: OwnerNote[] }) => { if (live) setNotes(d.notes); }).catch(() => { if (live) setNotes([]); });
    return () => { live = false; };
  }, [albumId, photo.id, photo.notes]);
  async function drop(id: string) {
    if (!window.confirm(t("Togliere questa dedica?", "Remove this message?"))) return;
    const res = await fetch(`/api/albums/${albumId}/notes/${id}`, { method: "DELETE" });
    if (!res.ok) return toast.error(t("Operazione non riuscita", "Something went wrong"));
    const next = (notes ?? []).filter((x) => x.id !== id);
    setNotes(next); onCount(next.length);
  }
  const likes = photo.likes ?? 0;
  return (
    <section className="alb-notes" aria-label={t("Dediche", "Messages")}>
      <h3>{likes > 0 && <><Heart size={14} aria-hidden="true" /> {likes === 1 ? t("1 mi piace", "1 like") : t(`${likes} mi piace`, `${likes} likes`)}{notes && notes.length > 0 ? " · " : ""}</>}{notes && notes.length > 0 ? t("Dediche", "Messages") : ""}</h3>
      {notes === null ? <p>{t("Carico…", "Loading…")}</p> : notes.length > 0 && (
        <ul>{notes.map((n) => <li key={n.id}><q>{n.body}</q><cite>{n.name}<button type="button" onClick={() => drop(n.id)}>{t("togli", "remove")}</button></cite></li>)}</ul>
      )}
    </section>
  );
}

export function Lightbox({ photo, t, when, onClose, onPrev, onNext, actions, below, overlay, onDoubleTap }: { photo: { url: string; thumb: string; guestName: string }; t: T; when: string; onClose: () => void; onPrev?: () => void; onNext?: () => void; actions?: React.ReactNode; below?: React.ReactNode; overlay?: React.ReactNode; onDoubleTap?: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") onPrev?.();
      else if (e.key === "ArrowRight") onNext?.();
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; };
  }, [onClose, onPrev, onNext]);
  // scorrimento col dito; doppio tocco sulla foto (mi piace, sulla pagina degli ospiti)
  const start = useRef<number | null>(null);
  const lastTap = useRef(0);
  return (
    <div className="alb-lb" role="dialog" aria-modal="true" aria-label={t(`Foto di ${photo.guestName}`, `Photo by ${photo.guestName}`)} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onTouchStart={(e) => { start.current = e.touches[0]?.clientX ?? null; }}
      onTouchEnd={(e) => { const s = start.current; const x = e.changedTouches[0]?.clientX; if (s === null || x === undefined) return; if (x - s > 60) onPrev?.(); else if (s - x > 60) onNext?.(); start.current = null; }}>
      <button type="button" className="alb-lb-x" onClick={onClose} aria-label={t("Chiudi", "Close")}><X size={20} /></button>
      {onPrev && <button type="button" className="alb-lb-nav is-prev" onClick={onPrev} aria-label={t("Foto precedente", "Previous photo")}><ChevronLeft size={26} /></button>}
      {onNext && <button type="button" className="alb-lb-nav is-next" onClick={onNext} aria-label={t("Foto successiva", "Next photo")}><ChevronRight size={26} /></button>}
      <figure className={`alb-lb-fig${below ? " has-below" : ""}`}>
        <div className="alb-lb-img" onDoubleClick={onDoubleTap}
          onTouchEnd={onDoubleTap ? (e) => { if (e.changedTouches.length !== 1) return; const now = Date.now(); if (now - lastTap.current < 320) { e.preventDefault(); lastTap.current = 0; onDoubleTap(); } else lastTap.current = now; } : undefined}>
          <img key={photo.url} src={photo.url} alt="" style={{ backgroundImage: `url(${photo.thumb})` }} />
          {overlay}
        </div>
        <figcaption>
          <span><Users size={14} aria-hidden="true" />{photo.guestName}<small>{when}</small></span>
          {actions && <span className="alb-acts">{actions}</span>}
        </figcaption>
        {below}
      </figure>
    </div>
  );
}

// ───────── Stampa ─────────
function PrintTab({ a, t, lang }: { a: AlbumData; t: T; lang: Lang }) {
  const LAYOUTS: { id: Layout; title: string; text: string; sizes: string }[] = [
    { id: "tent", title: t("Segnaposto da tavolo", "Table cards"), text: t("Cartoncino da piegare, si regge da solo sul tavolo. Due facce uguali.", "Card to fold, stands on its own on the table. Two identical faces."), sizes: t("Faccia 148×105 mm", "Face 148×105 mm") },
    { id: "flyer", title: t("Locandina", "Poster"), text: t("Un foglio intero, per l'ingresso, il bar o il tableau.", "A full sheet, for the entrance, the bar or the seating chart."), sizes: "A3 · A4 · A5 · A6" },
    { id: "cards", title: t("Biglietti QR", "QR cards"), text: t("Formato biglietto da visita, da lasciare sui piatti o nelle bomboniere.", "Business card size, to leave on plates or in favours."), sizes: "85×55 mm" },
    { id: "labels", title: t("Etichette quadrate", "Square labels"), text: t("Piccoli quadrati con il QR, anche su carta adesiva.", "Small squares with the QR, on sticker paper too."), sizes: "60×60 mm" },
  ];
  const PER: Record<Layout, Partial<Record<Paper, string>>> = {
    flyer: { A3: t("1 locandina", "1 poster"), A4: t("1 locandina", "1 poster"), A5: t("1 locandina", "1 poster"), A6: t("1 locandina", "1 poster") },
    tent: { A3: t("4 segnaposto", "4 cards"), A4: t("2 segnaposto", "2 cards"), A5: t("1 segnaposto", "1 card") },
    cards: { A3: t("21 biglietti", "21 cards"), A4: t("10 biglietti", "10 cards") },
    labels: { A4: t("12 etichette", "12 labels"), A5: t("6 etichette", "6 labels") },
  };
  const [layout, setLayout] = useState<Layout>("tent");
  const [paper, setPaper] = useState<Paper>("A4");
  const [accent, setAccent] = useState(a.settings.accent);
  const [message, setMessage] = useState(a.settings.printMessage);
  const [printLang, setPrintLang] = useState<Lang>(lang);
  const papers = a.papers[layout];
  useEffect(() => { if (!papers.includes(paper)) setPaper(papers.includes("A4") ? "A4" : papers[0]); }, [papers, paper]);
  const query = useMemo(() => new URLSearchParams({ layout, paper: papers.includes(paper) ? paper : papers.includes("A4") ? "A4" : papers[0], accent, lang: printLang, ...(message ? { message } : {}) }).toString(), [layout, paper, papers, accent, printLang, message]);
  // L'anteprima si aggiorna poco dopo l'ultima modifica (non a ogni lettera del messaggio).
  const [preview, setPreview] = useState(query);
  useEffect(() => { const id = setTimeout(() => setPreview(query), 500); return () => clearTimeout(id); }, [query]);

  return (
    <div className="alb-print">
      <div className="alb-print-side">
        <section className="alb-card">
          <h2>{t("1 · Cosa stampare", "1 · What to print")}</h2>
          <div className="alb-layouts" role="radiogroup" aria-label={t("Formato", "Format")}>
            {LAYOUTS.map((l) => (
              <button key={l.id} type="button" role="radio" aria-checked={layout === l.id} className={`alb-layout${layout === l.id ? " is-on" : ""}`} onClick={() => setLayout(l.id)}>
                <LayoutIcon id={l.id} />
                <span><b>{l.title}</b><small>{l.text}</small><em>{l.sizes}</em></span>
              </button>
            ))}
          </div>
        </section>
        <section className="alb-card">
          <h2>{t("2 · Carta", "2 · Paper")}</h2>
          <div className="alb-seg" role="radiogroup" aria-label={t("Formato della carta", "Paper size")}>
            {papers.map((p) => (
              <button key={p} type="button" role="radio" aria-checked={paper === p} className={paper === p ? "is-on" : ""} onClick={() => setPaper(p)}><b>{p}</b><small>{PER[layout][p]}</small></button>
            ))}
          </div>
          <h2 className="alb-mt">{t("3 · Stile", "3 · Style")}</h2>
          <div className="alb-swatches" role="radiogroup" aria-label={t("Colore", "Colour")}>
            {a.accents.map((c) => <button key={c} type="button" role="radio" aria-checked={accent === c} aria-label={c} className={accent === c ? "is-on" : ""} style={{ background: c }} onClick={() => setAccent(c)} />)}
          </div>
          {layout === "flyer" && (
            <label className="demo-field alb-mt">
              <span>{t("Frase sulla locandina (facoltativa)", "Line on the poster (optional)")}</span>
              <input value={message} maxLength={140} onChange={(e) => setMessage(e.target.value)} placeholder={printLang === "en" ? "Help us collect the memories of this day" : "Aiutateci a raccogliere i ricordi di questa giornata"} />
            </label>
          )}
          <div className="alb-seg is-small alb-mt" role="radiogroup" aria-label={t("Lingua dei testi stampati", "Printed text language")}>
            {(["it", "en"] as const).map((l) => <button key={l} type="button" role="radio" aria-checked={printLang === l} className={printLang === l ? "is-on" : ""} onClick={() => setPrintLang(l)}><b>{l === "it" ? "Italiano" : "English"}</b></button>)}
          </div>
        </section>
        <section className="alb-card alb-tips">
          <h2>{t("Consigli di stampa", "Printing tips")}</h2>
          <ul>
            <li>{t("Stampa al 100% (dimensione reale): non «adatta alla pagina».", "Print at 100% (actual size): not “fit to page”.")}</li>
            <li>{t("Per i segnaposto usa cartoncino da 250–300 g/m², piega sulla linea centrale.", "For table cards use 250–300 gsm card, fold on the centre line.")}</li>
            <li>{t("Taglia lungo i segni agli angoli per biglietti ed etichette.", "Cut along the corner marks for cards and labels.")}</li>
            <li>{t("Prova il QR con il telefono prima di stamparne tanti.", "Test the QR with your phone before printing many.")}</li>
          </ul>
        </section>
      </div>
      <section className="alb-card alb-preview">
        <div className="alb-card-head">
          <h2>{t("Anteprima", "Preview")}</h2>
          <div className="alb-acts">
            <a className="btn outline small" href={`/api/albums/${a.id}/print.pdf?${query}`} target="_blank" rel="noreferrer"><ExternalLink size={15} aria-hidden="true" />{t("Apri", "Open")}</a>
            <a className="btn solid small" href={`/api/albums/${a.id}/print.pdf?${query}&download=1`}><Download size={15} aria-hidden="true" />{t("Scarica il PDF", "Download the PDF")}</a>
          </div>
        </div>
        <iframe key={preview} title={t("Anteprima di stampa", "Print preview")} src={`/api/albums/${a.id}/print.pdf?${preview}#view=FitH&toolbar=0`} />
      </section>
    </div>
  );
}

function LayoutIcon({ id }: { id: Layout }) {
  const common = { width: 46, height: 46, viewBox: "0 0 46 46", fill: "none", stroke: "currentColor", strokeWidth: 1.4, "aria-hidden": true } as const;
  if (id === "tent") return <svg {...common}><path d="M6 36 L23 10 L40 36" /><path d="M6 36h34" /><rect x="17" y="21" width="8" height="8" rx="1" /></svg>;
  if (id === "flyer") return <svg {...common}><rect x="11" y="5" width="24" height="36" rx="1.5" /><rect x="18" y="17" width="10" height="10" rx="1" /><path d="M16 11h14M17 32h12" /></svg>;
  if (id === "cards") return <svg {...common}><rect x="5" y="12" width="36" height="22" rx="2" /><rect x="9" y="16" width="12" height="12" rx="1" /><path d="M25 19h11M25 24h8" /></svg>;
  return <svg {...common}><rect x="7" y="7" width="14" height="14" rx="2.5" /><rect x="25" y="7" width="14" height="14" rx="2.5" /><rect x="7" y="25" width="14" height="14" rx="2.5" /><rect x="25" y="25" width="14" height="14" rx="2.5" /></svg>;
}

// ───────── Foto di copertina della pagina degli ospiti ─────────
function CoverCard({ a, t, en, onChange }: { a: AlbumData; t: T; en: boolean; onChange: (cover: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    const out = await uploadAlbumCover(a.id, file, en);
    setBusy(false);
    if (out.error) return toast.error(out.error);
    onChange(out.cover ?? null);
    toast.success(t("Foto di copertina aggiornata.", "Cover photo updated."));
  }
  async function remove() {
    setBusy(true);
    const res = await fetch(`/api/albums/${a.id}/cover`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) return toast.error(t("Operazione non riuscita", "Something went wrong"));
    onChange(null);
  }
  return (
    <section className="alb-card alb-cover-card">
      <h2>{t("Foto di copertina", "Cover photo")}</h2>
      <p className="hint">{a.settings.cover ? t("La vedono gli ospiti appena aprono la pagina, dietro i vostri nomi.", "Guests see it as soon as they open the page, behind your names.") : t("Ora c'è la copertina predefinita, illustrata per il vostro tipo di evento. Potete sostituirla con una vostra foto.", "For now there's the default cover, illustrated for your type of event. You can replace it with a photo of yours.")}</p>
      <div className="alb-cover-row">
        <span className="alb-cover-prev">{a.settings.cover ? <img src={a.settings.cover} alt="" /> : <CoverArt eventType={a.eventType} className="alb-cover-art" id="dash" />}</span>
        <div className="alb-acts">
          <button type="button" className="btn solid small" disabled={busy} onClick={() => input.current?.click()}>{busy ? t("Carico…", "Uploading…") : a.settings.cover ? t("Cambia foto", "Change photo") : t("Scegli una foto", "Choose a photo")}</button>
          {a.settings.cover && <button type="button" className="btn outline small" disabled={busy} onClick={remove}>{t("Togli", "Remove")}</button>}
        </div>
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
    </section>
  );
}

// ───────── Impostazioni ─────────
function SettingsTab({ a, t, lang, onSaved }: { a: AlbumData; t: T; lang: Lang; onSaved: (a: AlbumData) => void }) {
  const [title, setTitle] = useState(a.title);
  const [eventDate, setEventDate] = useState(a.eventDate ?? "");
  const [venue, setVenue] = useState(a.venue);
  const [eventType, setEventType] = useState<EventType>((EVENT_TYPES.find((x) => x.id === a.eventType)?.id ?? "wedding") as EventType);
  const [welcome, setWelcome] = useState(a.settings.welcome);
  const [accent, setAccent] = useState(a.settings.accent);
  const [link, setLink] = useState(a.invitation ? `i:${a.invitation.id}` : a.planner ? `p:${a.planner.id}` : "");
  const [busy, setBusy] = useState(false);

  async function save(body: Record<string, unknown>, okMsg = t("Salvato.", "Saved.")) {
    setBusy(true);
    const res = await fetch(`/api/albums/${a.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const out = (await res.json().catch(() => ({}))) as AlbumData & { error?: string };
    setBusy(false);
    if (!res.ok) return toast.error(out.error ?? t("Salvataggio non riuscito", "Save failed"));
    onSaved({ ...a, ...out, linkable: a.linkable });
    setTitle(out.title); setEventDate(out.eventDate ?? ""); setVenue(out.venue);
    toast.success(okMsg);
  }
  const linkBody = () => (link.startsWith("i:") ? { invitationId: link.slice(2) } : link.startsWith("p:") ? { plannerId: link.slice(2) } : {});

  return (
    <div className="alb-settings">
      <section className="alb-card">
        <h2>{t("L'evento", "The event")}</h2>
        <form className="alb-form" onSubmit={(e) => { e.preventDefault(); void save({ title, eventDate: eventDate || null, venue, eventType }); }}>
          <label className="demo-field"><span>{t("Tipo di evento", "Event type")}</span>
            <select value={eventType} onChange={(e) => setEventType(e.target.value as EventType)}>{EVENT_TYPES.map((x) => <option key={x.id} value={x.id}>{lang === "en" ? x.labelEn : x.label}</option>)}</select>
          </label>
          <label className="demo-field"><span>{eventPhrases(eventType, lang).names}</span><input value={title} maxLength={120} required onChange={(e) => setTitle(e.target.value)} /></label>
          <DatePicker label={t("Data", "Date")} value={eventDate} onChange={setEventDate} lang={lang} />
          <label className="demo-field"><span>{t("Luogo", "Venue")}</span><input value={venue} maxLength={160} onChange={(e) => setVenue(e.target.value)} /></label>
          <button type="submit" className="btn solid small" disabled={busy || !title.trim()}>{t("Salva", "Save")}</button>
        </form>
      </section>

      <section className="alb-card">
        <h2>{t("Collegamento", "Link")}</h2>
        <p className="hint">{t("Collegato a un invito o a un planner, l'album ne copia nome, data e luogo. Potete sempre modificarli qui sopra.", "Linked to an invitation or a planner, the album copies its name, date and venue. You can always edit them above.")}</p>
        <label className="demo-field">
          <span>{t("Collega a", "Link to")}</span>
          <select value={link} onChange={(e) => setLink(e.target.value)}>
            <option value="">{t("Nessun collegamento", "No link")}</option>
            {(a.linkable?.invitations.length ?? 0) > 0 && <optgroup label={t("Inviti", "Invitations")}>{a.linkable!.invitations.map((i) => <option key={i.id} value={`i:${i.id}`}>{i.title || t("Invito senza titolo", "Untitled invitation")}</option>)}</optgroup>}
            {(a.linkable?.planners.length ?? 0) > 0 && <optgroup label="Planner">{a.linkable!.planners.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.title || t("Planner senza titolo", "Untitled planner")}</option>)}</optgroup>}
          </select>
        </label>
        <div className="alb-acts">
          <button type="button" className="btn solid small" disabled={busy} onClick={() => save({ link: linkBody(), sync: true }, t("Collegamento salvato, dati copiati.", "Link saved, details copied."))}>{t("Collega e copia i dati", "Link and copy the details")}</button>
          {link && <button type="button" className="btn outline small" disabled={busy} onClick={() => save({ link: linkBody(), sync: false })}>{t("Collega senza copiare", "Link without copying")}</button>}
        </div>
      </section>

      <CoverCard a={a} t={t} en={lang === "en"} onChange={(cover) => onSaved({ ...a, settings: { ...a.settings, cover } })} />

      <section className="alb-card">
        <h2>{t("Pagina degli ospiti", "Guest page")}</h2>
        <div className="alb-toggle">
          <span><b>{t("Caricamento aperto", "Uploads open")}</b><small>{t("Spento, gli ospiti vedono la pagina ma non caricano più foto.", "Off, guests see the page but can't upload any more.")}</small></span>
          <Switch checked={a.uploadsOpen} onChange={(v) => save({ uploadsOpen: v }, v ? t("Caricamento aperto.", "Uploads open.") : t("Caricamento chiuso.", "Uploads closed."))} ariaLabel={t("Caricamento aperto", "Uploads open")} />
        </div>
        <div className="alb-toggle">
          <span><b>{t("Gli ospiti vedono tutte le foto", "Guests see all photos")}</b><small>{t("Spento, ognuno vede solo le proprie. Voi le vedete sempre tutte.", "Off, each guest sees only their own. You always see them all.")}</small></span>
          <Switch checked={a.guestGallery} onChange={(v) => save({ guestGallery: v })} ariaLabel={t("Gli ospiti vedono tutte le foto", "Guests see all photos")} />
        </div>
        <div className="alb-toggle">
          <span><b>{t("Mi piace e dediche", "Likes and messages")}</b><small>{t("Gli ospiti mettono mi piace e lasciano dediche sotto le foto. Le dediche le potete togliere voi.", "Guests like photos and leave messages under them. You can remove any message.")}</small></span>
          <Switch checked={a.settings.reactions !== false} onChange={(v) => save({ reactions: v }, v ? t("Mi piace e dediche accesi.", "Likes and messages on.") : t("Mi piace e dediche spenti.", "Likes and messages off."))} ariaLabel={t("Mi piace e dediche", "Likes and messages")} />
        </div>
        <label className="demo-field alb-mt">
          <span>{t("Messaggio di benvenuto (facoltativo)", "Welcome message (optional)")}</span>
          <textarea rows={3} maxLength={400} value={welcome} onChange={(e) => setWelcome(e.target.value)} placeholder={t("Grazie di essere qui! Caricate le foto più belle della giornata.", "Thank you for being here! Upload your best photos of the day.")} />
        </label>
        <span className="alb-label">{t("Colore della pagina e delle stampe", "Colour of the page and prints")}</span>
        <div className="alb-swatches">{a.accents.map((c) => <button key={c} type="button" aria-label={c} aria-pressed={accent === c} className={accent === c ? "is-on" : ""} style={{ background: c }} onClick={() => setAccent(c)} />)}</div>
        <div className="alb-acts alb-mt">
          <button type="button" className="btn solid small" disabled={busy} onClick={() => save({ welcome, accent })}>{t("Salva", "Save")}</button>
          <a className="btn outline small" href={a.url} target="_blank" rel="noreferrer"><ExternalLink size={15} aria-hidden="true" />{t("Vedi la pagina", "See the page")}</a>
        </div>
      </section>

      <section className="alb-card alb-limit">
        <h2>{t("Spazio dell'album", "Album capacity")}</h2>
        <p>{a.limits.photos ? t(`Questo album accoglie fino a ${a.limits.photos} foto. Ne servono di più? Scriveteci e lo ampliamo.`, `This album holds up to ${a.limits.photos} photos. Need more? Write to us and we'll extend it.`) : t("Questo album non ha limiti di foto.", "This album has no photo limit.")}</p>
      </section>
    </div>
  );
}
