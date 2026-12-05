"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Camera, Check, Download, Heart, ImagePlus, Loader2, Lock, MessageCircle, PenLine, Trash2 } from "lucide-react";
import { Lightbox } from "./AlbumDashboard";
import { decodeImage as decode, toJpeg } from "./image";
import "./lightbox.css";

type Lang = "it" | "en";
export type PublicAlbum = {
  title: string; eventDate: string | null; venue: string; eventType: string; welcome: string; accent: string; cover: string | null;
  uploadsOpen: boolean; guestGallery: boolean; photos: number; guests: number; reactions?: boolean;
  limits: { photoBytes: number; perGuest: number };
  remaining: number | null;
};
type Shot = { id: string; guestName: string; mine: boolean; url: string; thumb: string; createdAt: string; likes?: number; notes?: number; liked?: boolean };
type Note = { id: string; name: string; body: string; createdAt: string; mine: boolean };
type Item = { id: string; file: File; status: "waiting" | "preparing" | "uploading" | "done" | "error"; progress: number; preview?: string; error?: string };

const MAX_SIDE = 2560;
const THUMB_SIDE = 480;

// Chiave segreta dell'ospite per questo album: riconosce le sue foto (per mostrarle e per toglierle) senza account.
function guestKey(slug: string): string {
  const k = `bespoke-album-key:${slug}`;
  try {
    const v = window.localStorage.getItem(k);
    if (v && /^[0-9a-f]{32,64}$/.test(v)) return v;
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const made = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    window.localStorage.setItem(k, made);
    return made;
  } catch {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
}

function send(slug: string, form: FormData, onProgress: (p: number) => void): Promise<{ ok: boolean; status: number; body: { error?: string; full?: boolean } }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/public/albums/${slug}/photos`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch { /* risposta vuota */ }
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, body });
    };
    xhr.onerror = () => resolve({ ok: false, status: 0, body: {} });
    xhr.send(form);
  });
}

export function AlbumGuest({ slug, initial, lang }: { slug: string; initial: PublicAlbum; lang: Lang }) {
  const en = lang === "en";
  const t = useCallback((it: string, eng: string) => (en ? eng : it), [en]);
  const [a] = useState(initial);
  const [name, setName] = useState("");
  const [draftName, setDraftName] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [key, setKey] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [remaining, setRemaining] = useState<number | null>(initial.remaining);
  const [view, setView] = useState<"mine" | "all" | "top">(initial.guestGallery ? "all" : "mine");
  const reactions = !!initial.reactions && initial.guestGallery;
  const [shots, setShots] = useState<Shot[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [full, setFull] = useState(initial.remaining === 0);
  const running = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setKey(guestKey(slug));
    try {
      const n = window.localStorage.getItem("bespoke-album-name") ?? "";
      setName(n);
      setDraftName(n);
    } catch { /* senza memoria del browser si chiede il nome a ogni visita */ }
  }, [slug]);

  const loadShots = useCallback(async (offset: number, which = view) => {
    if (!key) return;
    const q = new URLSearchParams({ offset: String(offset), key, ...(which === "mine" ? { mine: "1" } : which === "top" ? { sort: "top" } : {}) });
    const res = await fetch(`/api/public/albums/${slug}/photos?${q}`);
    if (!res.ok) return;
    const d = (await res.json()) as { photos: Shot[]; hasMore: boolean };
    setShots((s) => (offset ? [...s, ...d.photos] : d.photos));
    setHasMore(d.hasMore);
  }, [key, slug, view]);
  useEffect(() => { void loadShots(0); }, [loadShots]);

  function saveName(e: React.FormEvent) {
    e.preventDefault();
    const n = draftName.replace(/\s+/g, " ").trim().slice(0, 60);
    if (!n) return;
    setName(n);
    setEditingName(false);
    try { window.localStorage.setItem("bespoke-album-name", n); } catch { /* niente */ }
  }

  // Coda: una foto alla volta viene preparata, due alla volta viaggiano.
  const pump = useCallback(async (queue: Item[]) => {
    if (running.current) return;
    running.current = true;
    const update = (id: string, patch: Partial<Item>) => setItems((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    let left = remaining;
    const work = async (it: Item) => {
      if (left !== null && left <= 0) {
        update(it.id, { status: "error", error: t("L'album è al completo", "The album is full") });
        setFull(true);
        return;
      }
      update(it.id, { status: "preparing" });
      let photo: Blob;
      let thumb: Blob;
      try {
        const img = await decode(it.file);
        photo = await toJpeg(img, MAX_SIDE, 0.86);
        thumb = await toJpeg(img, THUMB_SIDE, 0.78);
        if ("close" in img) img.close();
      } catch {
        update(it.id, { status: "error", error: t("Formato non supportato", "Unsupported format") });
        return;
      }
      update(it.id, { status: "uploading", preview: URL.createObjectURL(thumb), progress: 0 });
      const form = new FormData();
      form.append("name", name);
      form.append("key", key);
      form.append("photo", photo, "photo.jpg");
      form.append("thumb", thumb, "thumb.jpg");
      let r = await send(slug, form, (p) => update(it.id, { progress: p }));
      if (!r.ok && (r.status === 0 || r.status === 429 || r.status >= 500)) {
        await new Promise((res) => setTimeout(res, 2500));
        r = await send(slug, form, (p) => update(it.id, { progress: p }));
      }
      if (r.ok) {
        update(it.id, { status: "done", progress: 1 });
        if (left !== null) { left -= 1; setRemaining(left); }
      } else {
        if (r.body.full) { setFull(true); left = 0; setRemaining(0); }
        update(it.id, { status: "error", error: r.body.error ?? (r.status === 0 ? t("Connessione assente, riprova", "No connection, try again") : t("Caricamento non riuscito", "Upload failed")) });
      }
    };
    const list = [...queue];
    const lanes = Array.from({ length: 2 }, async () => {
      for (let it = list.shift(); it; it = list.shift()) await work(it);
    });
    await Promise.all(lanes);
    running.current = false;
    void loadShots(0);
  }, [key, name, remaining, slug, t, loadShots]);

  function pick(files: FileList | null) {
    if (!files?.length) return;
    const fresh: Item[] = Array.from(files)
      .filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name))
      .slice(0, 100)
      .map((file, n) => ({ id: `${Date.now().toString(36)}-${n}-${Math.random().toString(36).slice(2, 8)}`, file, status: "waiting" as const, progress: 0 }));
    if (!fresh.length) return;
    setItems((x) => [...fresh, ...x]);
    void pump(fresh);
  }

  async function removeMine(s: Shot) {
    if (!window.confirm(t("Togliere questa foto dall'album?", "Remove this photo from the album?"))) return;
    const res = await fetch(`/api/public/albums/${slug}/photos/${s.id}?key=${key}`, { method: "DELETE" });
    if (res.ok) {
      setShots((x) => x.filter((y) => y.id !== s.id));
      setOpen(null);
      if (remaining !== null) { setRemaining(remaining + 1); setFull(false); }
    }
  }

  // Mi piace: subito sulla pagina, poi confermato dal server (che rimanda il conteggio vero).
  async function toggleLike(s: Shot, on = !s.liked) {
    if (!key || !reactions || s.liked === on) return;
    const patch = (likes: number, liked: boolean) => setShots((x) => x.map((y) => (y.id === s.id ? { ...y, likes, liked } : y)));
    patch(Math.max(0, (s.likes ?? 0) + (on ? 1 : -1)), on);
    const res = await fetch(`/api/public/albums/${slug}/photos/${s.id}/like`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, on }) }).catch(() => null);
    if (res?.ok) { const d = (await res.json()) as { likes: number; liked: boolean }; patch(d.likes, d.liked); }
    else patch(s.likes ?? 0, !!s.liked);
  }

  const done = items.filter((i) => i.status === "done").length;
  const active = items.filter((i) => i.status === "waiting" || i.status === "preparing" || i.status === "uploading").length;
  const dateLabel = a.eventDate ? new Intl.DateTimeFormat(en ? "en-GB" : "it-IT", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${a.eventDate}T12:00:00`)) : "";
  const canUpload = a.uploadsOpen && !full;

  return (
    <main className={`ag${a.cover ? " has-cover" : ""}`} style={{ ["--ag-accent" as string]: a.accent }}>
      {/* Copertina: sfondo a tutto schermo che sfuma nella carta; il testo sta in un riquadro di vetro. */}
      {a.cover && <div className="ag-bg" aria-hidden="true"><i style={{ backgroundImage: `url(${a.cover})` }} /></div>}
      <header className="ag-hero">
        <span className="ag-kicker">{t("Album fotografico", "Photo album")}</span>
        <h1>{a.title}</h1>
        {(dateLabel || a.venue) && <p className="ag-sub">{[dateLabel, a.venue].filter(Boolean).join(" · ")}</p>}
        <span className="ag-rule" aria-hidden="true" />
        <p className="ag-welcome">{a.welcome || t("Condividete con noi le foto di questa giornata: le raccogliamo tutte qui.", "Share your photos of this day with us: we're collecting them all here.")}</p>
      </header>

      <p className="ag-private"><Lock size={15} aria-hidden="true" /><span><b>{t("Album privato.", "Private album.")}</b> {t("Lo vede solo chi ha il link o il QR. Niente viene pubblicato sui social.", "Only people with the link or the QR can see it. Nothing is posted on social media.")}</span></p>

      {!a.uploadsOpen ? (
        <section className="ag-card ag-closed"><Lock size={18} aria-hidden="true" /><p>{t("Il caricamento delle foto è chiuso. Grazie a tutti!", "Photo uploads are closed. Thank you, everyone!")}</p></section>
      ) : !name || editingName ? (
        <form className="ag-card ag-name" onSubmit={saveName}>
          <label htmlFor="ag-name">{t("Come ti chiami?", "What's your name?")}</label>
          <p>{t("Così gli sposi sapranno chi ha scattato le foto.", "So the hosts know who took the photos.")}</p>
          <div className="ag-name-row">
            <input id="ag-name" value={draftName} onChange={(e) => setDraftName(e.target.value)} maxLength={60} autoComplete="name" placeholder={t("Nome e cognome", "First and last name")} autoFocus />
            <button type="submit" className="ag-btn" disabled={!draftName.trim()}>{t("Continua", "Continue")}</button>
          </div>
        </form>
      ) : (
        <section className="ag-card ag-up">
          <p className="ag-hi">{t(`Ciao ${name}!`, `Hi ${name}!`)} <button type="button" className="ag-link" onClick={() => { setDraftName(name); setEditingName(true); }}><PenLine size={13} aria-hidden="true" />{t("cambia nome", "change name")}</button></p>
          {canUpload ? (
            <>
              <div className="ag-up-btns">
                <button type="button" className="ag-btn is-big" onClick={() => fileInput.current?.click()}><ImagePlus size={20} aria-hidden="true" />{t("Scegli le foto", "Choose photos")}</button>
                <button type="button" className="ag-btn is-ghost" onClick={() => cameraInput.current?.click()}><Camera size={20} aria-hidden="true" />{t("Scatta", "Snap")}</button>
              </div>
              <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => { pick(e.target.files); e.target.value = ""; }} />
              <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { pick(e.target.files); e.target.value = ""; }} />
              <p className="ag-note">{remaining !== null ? t(`Ci sono ancora ${remaining} posti nell'album.`, `There are ${remaining} spots left in the album.`) : t("Puoi caricarne quante vuoi.", "Upload as many as you like.")}</p>
            </>
          ) : (
            <p className="ag-full"><AlertCircle size={16} aria-hidden="true" />{t("L'album è al completo: grazie per le vostre foto!", "The album is full: thank you for your photos!")}</p>
          )}
          {items.length > 0 && (
            <div className="ag-queue" aria-live="polite">
              <p className="ag-queue-head">{active ? t(`Carico… ${done} di ${items.length}`, `Uploading… ${done} of ${items.length}`) : t(`${done} ${done === 1 ? "foto caricata" : "foto caricate"}. Grazie!`, `${done} ${done === 1 ? "photo" : "photos"} uploaded. Thank you!`)}</p>
              <ul>
                {items.slice(0, 24).map((i) => (
                  <li key={i.id} className={`is-${i.status}`} title={i.error}>
                    {i.preview ? <img src={i.preview} alt="" /> : <span className="ag-q-ph" />}
                    {i.status === "uploading" && <span className="ag-q-bar"><i style={{ width: `${Math.round(i.progress * 100)}%` }} /></span>}
                    {(i.status === "preparing" || i.status === "waiting") && <span className="ag-q-ico"><Loader2 size={16} className="ag-spin" aria-hidden="true" /></span>}
                    {i.status === "done" && <span className="ag-q-ico is-ok"><Check size={14} aria-hidden="true" /></span>}
                    {i.status === "error" && <span className="ag-q-ico is-err"><AlertCircle size={14} aria-hidden="true" /></span>}
                  </li>
                ))}
              </ul>
              {items.some((i) => i.status === "error") && <p className="ag-err">{items.find((i) => i.status === "error")?.error}</p>}
            </div>
          )}
        </section>
      )}

      <section className="ag-gallery">
        <div className="ag-gallery-head">
          {a.guestGallery ? (
            <div className="ag-seg" role="tablist">
              <button type="button" role="tab" aria-selected={view === "all"} className={view === "all" ? "is-on" : ""} onClick={() => setView("all")}>{t("Album", "Album")}</button>
              {reactions && <button type="button" role="tab" aria-selected={view === "top"} className={view === "top" ? "is-on" : ""} onClick={() => setView("top")}>{t("Più amate", "Most loved")}</button>}
              <button type="button" role="tab" aria-selected={view === "mine"} className={view === "mine" ? "is-on" : ""} onClick={() => setView("mine")}>{t("Le mie", "Mine")}</button>
            </div>
          ) : (
            <h2>{t("Le tue foto", "Your photos")}</h2>
          )}
        </div>
        {shots.length === 0 ? (
          <p className="ag-empty">{view === "mine" ? t("Le foto che carichi compariranno qui.", "The photos you upload will appear here.") : view === "top" ? t("Ancora nessun mi piace: tocca due volte una foto che ti piace.", "No likes yet: double-tap a photo you love.") : t("Ancora nessuna foto: inizia tu!", "No photos yet: be the first!")}</p>
        ) : (
          <ul className={`ag-grid${view === "all" ? " has-lead" : ""}`}>
            {shots.map((s, i) => (
              <li key={s.id}>
                <button type="button" onClick={() => setOpen(i)} aria-label={t(`Foto di ${s.guestName}`, `Photo by ${s.guestName}`)}>
                  <img src={s.thumb} alt="" loading="lazy" />
                  {reactions && ((s.likes ?? 0) > 0 || (s.notes ?? 0) > 0) && (
                    <span className="ag-tile-meta">
                      {(s.likes ?? 0) > 0 && <span className={s.liked ? "is-on" : ""}><Heart size={12} aria-hidden="true" />{s.likes}</span>}
                      {(s.notes ?? 0) > 0 && <span><MessageCircle size={12} aria-hidden="true" />{s.notes}</span>}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        {hasMore && <button type="button" className="ag-btn is-ghost ag-more" onClick={() => loadShots(shots.length)}>{t("Altre foto", "More photos")}</button>}
      </section>

      <footer className="ag-foot">The Bespoke Invite</footer>

      {open !== null && shots[open] && (
        <GuestViewer
          shot={shots[open]}
          slug={slug}
          guestKey={key}
          name={name}
          onName={(n) => { setName(n); setDraftName(n); try { window.localStorage.setItem("bespoke-album-name", n); } catch { /* niente */ } }}
          reactions={reactions}
          t={t}
          en={en}
          onClose={() => setOpen(null)}
          onPrev={open > 0 ? () => setOpen(open - 1) : undefined}
          onNext={open < shots.length - 1 ? () => setOpen(open + 1) : undefined}
          onLike={(on) => toggleLike(shots[open], on)}
          onNotes={(n) => setShots((x) => x.map((y, i) => (i === open ? { ...y, notes: n } : y)))}
          onRemove={shots[open].mine ? () => removeMine(shots[open]) : undefined}
        />
      )}
    </main>
  );
}

// Foto aperta, sulla pagina degli ospiti: mi piace (anche con doppio tocco), scarica, dediche degli invitati.
function GuestViewer({ shot, slug, guestKey, name, onName, reactions, t, en, onClose, onPrev, onNext, onLike, onNotes, onRemove }: {
  shot: Shot; slug: string; guestKey: string; name: string; onName: (n: string) => void; reactions: boolean; t: (it: string, en: string) => string; en: boolean;
  onClose: () => void; onPrev?: () => void; onNext?: () => void; onLike: (on?: boolean) => void; onNotes: (n: number) => void; onRemove?: () => void;
}) {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [draft, setDraft] = useState("");
  const [who, setWho] = useState(name);
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [burst, setBurst] = useState(0);
  useEffect(() => { setWho(name); }, [name]);
  useEffect(() => {
    setNotes(null); setWriting(false); setErr("");
    if (!reactions) return;
    let live = true;
    fetch(`/api/public/albums/${slug}/photos/${shot.id}/notes?key=${guestKey}`).then((r) => (r.ok ? r.json() : { notes: [] })).then((d: { notes: Note[] }) => { if (live) setNotes(d.notes); }).catch(() => { if (live) setNotes([]); });
    return () => { live = false; };
  }, [shot.id, slug, guestKey, reactions]);

  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    const n = who.replace(/\s+/g, " ").trim().slice(0, 60);
    if (!body || !n) return;
    setBusy(true); setErr("");
    const res = await fetch(`/api/public/albums/${slug}/photos/${shot.id}/notes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: guestKey, name: n, body }) }).catch(() => null);
    setBusy(false);
    const out = (await res?.json().catch(() => ({}))) as Note & { error?: string };
    if (!res?.ok) { setErr(out?.error ?? t("Dedica non salvata, riprova", "Message not saved, try again")); return; }
    if (n !== name) onName(n);
    const next = [...(notes ?? []), out];
    setNotes(next); onNotes(next.length); setDraft(""); setWriting(false);
  }
  async function removeNote(id: string) {
    const res = await fetch(`/api/public/albums/${slug}/notes/${id}?key=${guestKey}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) return;
    const next = (notes ?? []).filter((x) => x.id !== id);
    setNotes(next); onNotes(next.length);
  }
  const like = () => { if (!shot.liked) { onLike(true); } setBurst((b) => b + 1); };
  const when = new Intl.DateTimeFormat(en ? "en-GB" : "it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(shot.createdAt));
  const likes = shot.likes ?? 0;

  return (
    <Lightbox
      photo={shot}
      t={t}
      when={when}
      onClose={onClose}
      onPrev={onPrev}
      onNext={onNext}
      onDoubleTap={reactions ? like : undefined}
      overlay={reactions && burst > 0 ? <Heart key={burst} className="alb-burst go" fill="currentColor" aria-hidden="true" /> : null}
      actions={<>
        {reactions && <button type="button" className={`btn small alb-like${shot.liked ? " is-on" : ""}`} aria-pressed={!!shot.liked} onClick={() => onLike(!shot.liked)}><Heart size={15} aria-hidden="true" />{likes === 1 ? t("1 mi piace", "1 like") : t(`${likes} mi piace`, `${likes} likes`)}</button>}
        {reactions && <button type="button" className="btn small" onClick={() => setWriting((w) => !w)}><PenLine size={15} aria-hidden="true" />{t("Dedica", "Message")}</button>}
        <a className="btn small" href={`${shot.url}?download=1`} aria-label={t("Scarica la foto", "Download the photo")}><Download size={15} aria-hidden="true" /></a>
        {onRemove && <button type="button" className="btn small alb-danger" onClick={onRemove}><Trash2 size={15} aria-hidden="true" />{t("Togli", "Remove")}</button>}
      </>}
      below={reactions ? (
        <section className="alb-notes" aria-label={t("Dediche", "Messages")}>
          <h3>{t("Dediche", "Messages")}</h3>
          {notes === null ? <p>{t("Carico…", "Loading…")}</p> : notes.length === 0 && !writing ? <p>{t("Ancora nessuna dedica. Lasciane una agli sposi!", "No messages yet. Leave one for the hosts!")}</p> : (
            <ul>
              {notes.map((n) => (
                <li key={n.id}><q>{n.body}</q><cite>{n.name}{n.mine && <button type="button" onClick={() => removeNote(n.id)}>{t("togli", "remove")}</button>}</cite></li>
              ))}
            </ul>
          )}
          {writing && (
            <form className="alb-note-form" onSubmit={addNote}>
              {!name && <input className="alb-note-name" value={who} onChange={(e) => setWho(e.target.value)} maxLength={60} placeholder={t("Il tuo nome", "Your name")} autoComplete="name" required />}
              <textarea value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={280} placeholder={t("Scrivi qualcosa per gli sposi", "Write something for the hosts")} autoFocus required />
              <div><span>{err || `${draft.length}/280`}</span><button type="submit" className="btn small" disabled={busy || !draft.trim() || !who.trim()}>{busy ? t("Invio…", "Sending…") : t("Lascia la dedica", "Leave the message")}</button></div>
            </form>
          )}
        </section>
      ) : undefined}
    />
  );
}
