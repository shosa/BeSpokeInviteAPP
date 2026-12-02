"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Camera, Check, ImagePlus, Loader2, Lock, PenLine, Trash2 } from "lucide-react";
import { Lightbox } from "./AlbumDashboard";
import "./lightbox.css";

type Lang = "it" | "en";
export type PublicAlbum = {
  title: string; eventDate: string | null; venue: string; eventType: string; welcome: string; accent: string;
  uploadsOpen: boolean; guestGallery: boolean; photos: number; guests: number;
  limits: { photoBytes: number; perGuest: number };
  remaining: number | null;
};
type Shot = { id: string; guestName: string; mine: boolean; url: string; thumb: string; createdAt: string };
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

// Foto ridotta nel browser: JPEG con lato lungo al massimo 2560 px, più una miniatura. Ridisegnarla toglie anche i
// metadati (posizione GPS compresa). L'orientamento della fotocamera è già applicato dal browser.
async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
}
function toJpeg(src: ImageBitmap | HTMLImageElement, side: number, quality: number): Promise<Blob> {
  const w0 = "naturalWidth" in src ? src.naturalWidth : src.width;
  const h0 = "naturalHeight" in src ? src.naturalHeight : src.height;
  const k = Math.min(1, side / Math.max(w0, h0));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w0 * k));
  canvas.height = Math.max(1, Math.round(h0 * k));
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("canvas"));
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("jpeg"))), "image/jpeg", quality));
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
  const [view, setView] = useState<"mine" | "all">(initial.guestGallery ? "all" : "mine");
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
    const q = new URLSearchParams({ offset: String(offset), key, ...(which === "mine" ? { mine: "1" } : {}) });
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

  const done = items.filter((i) => i.status === "done").length;
  const active = items.filter((i) => i.status === "waiting" || i.status === "preparing" || i.status === "uploading").length;
  const dateLabel = a.eventDate ? new Intl.DateTimeFormat(en ? "en-GB" : "it-IT", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${a.eventDate}T12:00:00`)) : "";
  const canUpload = a.uploadsOpen && !full;

  return (
    <main className="ag" style={{ ["--ag-accent" as string]: a.accent }}>
      <header className="ag-hero">
        <span className="ag-kicker">{t("Album fotografico", "Photo album")}</span>
        <h1>{a.title}</h1>
        {(dateLabel || a.venue) && <p className="ag-sub">{[dateLabel, a.venue].filter(Boolean).join(" · ")}</p>}
        <span className="ag-rule" aria-hidden="true" />
        <p className="ag-welcome">{a.welcome || t("Condividete con noi le foto di questa giornata: le raccogliamo tutte qui.", "Share your photos of this day with us: we're collecting them all here.")}</p>
      </header>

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
                <button type="button" className="ag-btn is-ghost" onClick={() => cameraInput.current?.click()}><Camera size={20} aria-hidden="true" />{t("Scatta ora", "Take a photo")}</button>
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
              <button type="button" role="tab" aria-selected={view === "all"} className={view === "all" ? "is-on" : ""} onClick={() => setView("all")}>{t("Tutte le foto", "All photos")}</button>
              <button type="button" role="tab" aria-selected={view === "mine"} className={view === "mine" ? "is-on" : ""} onClick={() => setView("mine")}>{t("Le mie", "Mine")}</button>
            </div>
          ) : (
            <h2>{t("Le tue foto", "Your photos")}</h2>
          )}
        </div>
        {shots.length === 0 ? (
          <p className="ag-empty">{view === "mine" ? t("Le foto che carichi compariranno qui.", "The photos you upload will appear here.") : t("Ancora nessuna foto: inizia tu!", "No photos yet: be the first!")}</p>
        ) : (
          <ul className="ag-grid">
            {shots.map((s, i) => (
              <li key={s.id}><button type="button" onClick={() => setOpen(i)} aria-label={t(`Foto di ${s.guestName}`, `Photo by ${s.guestName}`)}><img src={s.thumb} alt="" loading="lazy" /></button></li>
            ))}
          </ul>
        )}
        {hasMore && <button type="button" className="ag-btn is-ghost ag-more" onClick={() => loadShots(shots.length)}>{t("Altre foto", "More photos")}</button>}
      </section>

      <footer className="ag-foot">The Bespoke Invite</footer>

      {open !== null && shots[open] && (
        <Lightbox
          photo={shots[open]}
          t={t}
          when={new Intl.DateTimeFormat(en ? "en-GB" : "it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(shots[open].createdAt))}
          onClose={() => setOpen(null)}
          onPrev={open > 0 ? () => setOpen(open - 1) : undefined}
          onNext={open < shots.length - 1 ? () => setOpen(open + 1) : undefined}
          actions={shots[open].mine ? <button type="button" className="btn small alb-danger" onClick={() => removeMine(shots[open])}><Trash2 size={15} aria-hidden="true" />{t("Togli", "Remove")}</button> : undefined}
        />
      )}
    </main>
  );
}
