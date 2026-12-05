"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Camera, Check, ChevronLeft, ChevronRight, Download, Heart, Loader2, Lock, MessageCircle, PenLine, Trash2, X } from "lucide-react";
import { decodeImage as decode, toJpeg } from "./image";
import { CoverArt } from "./CoverArt";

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
type T = (it: string, en: string) => string;

const MAX_SIDE = 2560;
const THUMB_SIDE = 480;

// Chiave segreta dell'ospite per questo album: riconosce le sue foto, i suoi mi piace e le sue dediche senza account.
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

// Pagina degli ospiti (/f/<slug>): l'album con la copertina, le foto di tutti, i mi piace e le dediche.
// Un solo pulsante per aggiungere foto; il nome si chiede la prima volta in un foglio che sale dal basso.
export function AlbumGuest({ slug, initial, lang }: { slug: string; initial: PublicAlbum; lang: Lang }) {
  const en = lang === "en";
  const t = useCallback<T>((it, eng) => (en ? eng : it), [en]);
  const [a] = useState(initial);
  const [name, setName] = useState("");
  const [draftName, setDraftName] = useState("");
  const [sheet, setSheet] = useState<null | "name" | "rename" | "queue">(null);
  const [key, setKey] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [remaining, setRemaining] = useState<number | null>(initial.remaining);
  const [view, setView] = useState<"mine" | "all" | "top">(initial.guestGallery ? "all" : "mine");
  const [shots, setShots] = useState<Shot[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [full, setFull] = useState(initial.remaining === 0);
  const [added, setAdded] = useState(0);
  const [toast, setToast] = useState("");
  const running = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const reactions = !!initial.reactions && initial.guestGallery;

  useEffect(() => {
    setKey(guestKey(slug));
    try {
      const n = window.localStorage.getItem("bespoke-album-name") ?? "";
      setName(n);
      setDraftName(n);
    } catch { /* senza memoria del browser si chiede il nome a ogni visita */ }
  }, [slug]);

  const say = useCallback((msg: string) => { setToast(msg); window.setTimeout(() => setToast((x) => (x === msg ? "" : x)), 2600); }, []);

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

  function keepName(n: string) {
    setName(n);
    setDraftName(n);
    try { window.localStorage.setItem("bespoke-album-name", n); } catch { /* niente */ }
  }

  // Coda: una foto alla volta viene preparata, due alla volta viaggiano.
  const pump = useCallback(async (queue: Item[]) => {
    if (running.current) return;
    running.current = true;
    const update = (id: string, patch: Partial<Item>) => setItems((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    let left = remaining;
    let ok = 0;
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
        ok++;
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
    setAdded((n) => n + ok);
    void loadShots(0);
    // Tutto a posto: il foglio si chiude da solo e resta un grazie.
    if (ok === queue.length) {
      setSheet((s) => (s === "queue" ? null : s));
      setItems([]);
      say(ok === 1 ? t("Grazie! La foto è nell'album.", "Thank you! The photo is in the album.") : t(`Grazie! ${ok} foto sono nell'album.`, `Thank you! ${ok} photos are in the album.`));
    }
  }, [key, name, remaining, slug, t, loadShots, say]);

  function pick(files: FileList | null) {
    if (!files?.length) return;
    const fresh: Item[] = Array.from(files)
      .filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name))
      .slice(0, 100)
      .map((file, n) => ({ id: `${Date.now().toString(36)}-${n}-${Math.random().toString(36).slice(2, 8)}`, file, status: "waiting" as const, progress: 0 }));
    if (!fresh.length) return;
    setItems(fresh);
    setSheet("queue");
    void pump(fresh);
  }

  // Un solo pulsante: la prima volta chiede il nome, poi apre la galleria del telefono (dove si può anche scattare).
  function addPhotos() {
    if (!name) { setDraftName(""); setSheet("name"); return; }
    fileInput.current?.click();
  }
  function saveName(e: React.FormEvent) {
    e.preventDefault();
    const n = draftName.replace(/\s+/g, " ").trim().slice(0, 60);
    if (!n) return;
    const thenPick = sheet === "name";
    keepName(n);
    setSheet(null);
    if (thenPick) fileInput.current?.click();
  }

  async function removeMine(s: Shot) {
    if (!window.confirm(t("Togliere questa foto dall'album?", "Remove this photo from the album?"))) return;
    const res = await fetch(`/api/public/albums/${slug}/photos/${s.id}?key=${key}`, { method: "DELETE" });
    if (res.ok) {
      setShots((x) => x.filter((y) => y.id !== s.id));
      setOpen(null);
      setAdded((n) => n - 1);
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
  const failed = items.filter((i) => i.status === "error");
  const progress = items.length ? items.reduce((n, i) => n + (i.status === "done" || i.status === "error" ? 1 : i.status === "uploading" ? i.progress * 0.9 : 0), 0) / items.length : 0;
  const dateLabel = a.eventDate ? new Intl.DateTimeFormat(en ? "en-GB" : "it-IT", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${a.eventDate}T12:00:00`)) : "";
  const photoCount = Math.max(0, a.photos + added);
  const counts = photoCount === 0 ? t("Le prime foto le aggiungete voi", "You add the first photos")
    : photoCount === 1 ? t("1 foto", "1 photo")
    : a.guests > 1 ? t(`${photoCount} foto di ${a.guests} invitati`, `${photoCount} photos from ${a.guests} guests`) : t(`${photoCount} foto`, `${photoCount} photos`);

  return (
    <main className="ag" style={{ ["--ag-accent" as string]: a.accent }}>
      <header className="ag-cover">
        {a.cover ? <img src={a.cover} alt="" /> : <CoverArt eventType={a.eventType} className="ag-cover-art" id="ag" />}
        <div className="ag-cover-t">
          {(dateLabel || a.venue) && <span className="ag-cover-k">{[dateLabel, a.venue].filter(Boolean).join(" · ")}</span>}
          <h1>{a.title}</h1>
          <p>{counts}</p>
        </div>
      </header>

      <p className="ag-quote">{a.welcome || t("Aiutateci a raccogliere i ricordi di questa giornata", "Help us collect the memories of this day")}</p>

      <div className="ag-add">
        {!a.uploadsOpen ? (
          <button type="button" className="ag-btn" disabled><Lock size={18} aria-hidden="true" />{t("Gli sposi hanno chiuso l'album", "The hosts have closed the album")}</button>
        ) : full ? (
          <p className="ag-full"><AlertCircle size={16} aria-hidden="true" />{t("L'album è al completo: grazie per le vostre foto!", "The album is full: thank you for your photos!")}</p>
        ) : (
          <>
            <button type="button" className="ag-btn is-main" onClick={addPhotos}><Camera size={20} aria-hidden="true" />{t("Aggiungi le tue foto", "Add your photos")}</button>
            {name && (
              <p className="ag-as">
                {t(`Come ${name}`, `As ${name}`)} · <button type="button" onClick={() => { setDraftName(name); setSheet("rename"); }}>{t("cambia nome", "change name")}</button>
                {remaining !== null && <> · {t(`ancora ${remaining} posti`, `${remaining} spots left`)}</>}
              </p>
            )}
          </>
        )}
        <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => { pick(e.target.files); e.target.value = ""; }} />
      </div>

      <section className="ag-gallery">
        {a.guestGallery ? (
          <div className="ag-views" role="tablist" aria-label={t("Vista", "View")}>
            <button type="button" role="tab" aria-selected={view === "all"} onClick={() => setView("all")}>{t("Album", "Album")}</button>
            {reactions && <button type="button" role="tab" aria-selected={view === "top"} onClick={() => setView("top")}>{t("Più amate", "Most loved")}</button>}
            <button type="button" role="tab" aria-selected={view === "mine"} onClick={() => setView("mine")}>{t("Le mie", "Mine")}</button>
          </div>
        ) : (
          <h2 className="ag-h">{t("Le tue foto", "Your photos")}</h2>
        )}
        {shots.length === 0 ? (
          <div className="ag-empty">
            <b>{view === "mine" ? t("Non hai ancora aggiunto foto", "You haven't added any photos yet") : view === "top" ? t("Ancora nessun mi piace", "No likes yet") : t("Ancora nessuna foto", "No photos yet")}</b>
            {view === "mine" ? t("Quelle che aggiungi le ritrovi qui, con il tuo nome.", "The ones you add show up here, with your name.") : view === "top" ? t("Tocca due volte una foto che ti piace.", "Double-tap a photo you love.") : t("Inizia tu!", "Be the first!")}
          </div>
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
                  {s.mine && view !== "mine" && <span className="ag-tile-mine">{t("tua", "yours")}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {hasMore && <button type="button" className="ag-btn is-ghost ag-more" onClick={() => loadShots(shots.length)}>{t("Altre foto", "More photos")}</button>}
      </section>

      <footer className="ag-foot">The Bespoke Invite</footer>

      {(sheet === "name" || sheet === "rename") && (
        <Sheet onClose={() => setSheet(null)} label={t("Il tuo nome", "Your name")}>
          <form onSubmit={saveName}>
            <h2>{t("Come ti chiami?", "What's your name?")}</h2>
            <p>{t("Così gli sposi sapranno chi ha scattato le foto e scritto le dediche.", "So the hosts know who took the photos and wrote the messages.")}</p>
            <input value={draftName} onChange={(e) => setDraftName(e.target.value)} maxLength={60} autoComplete="name" placeholder={t("Nome e cognome", "First and last name")} autoFocus aria-label={t("Nome e cognome", "First and last name")} />
            <button type="submit" className="ag-btn is-main" disabled={!draftName.trim()}>{sheet === "name" ? t("Continua", "Continue") : t("Salva", "Save")}</button>
          </form>
        </Sheet>
      )}

      {sheet === "queue" && items.length > 0 && (
        <Sheet onClose={active ? undefined : () => { setSheet(null); setItems([]); }} label={t("Caricamento", "Upload")}>
          <h2>{active ? t(`Aggiungo ${items.length} foto…`, `Adding ${items.length} ${items.length === 1 ? "photo" : "photos"}…`) : t(`${done} di ${items.length} aggiunte`, `${done} of ${items.length} added`)}</h2>
          <span className="ag-prog" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}><i style={{ width: `${progress * 100}%` }} /></span>
          <p>{active ? t(`${done} di ${items.length}. Tieni aperta la pagina.`, `${done} of ${items.length}. Keep this page open.`) : failed[0]?.error ?? ""}</p>
          <ul className="ag-queue">
            {items.slice(0, 24).map((i) => (
              <li key={i.id} className={`is-${i.status}`} title={i.error}>
                {i.preview ? <img src={i.preview} alt="" /> : <span className="ag-q-ph" />}
                {(i.status === "preparing" || i.status === "waiting" || i.status === "uploading") && <span className="ag-q-ico"><Loader2 size={16} className="ag-spin" aria-hidden="true" /></span>}
                {i.status === "done" && <span className="ag-q-ico is-ok"><Check size={13} aria-hidden="true" /></span>}
                {i.status === "error" && <span className="ag-q-ico is-err"><AlertCircle size={13} aria-hidden="true" /></span>}
              </li>
            ))}
          </ul>
          {!active && <button type="button" className="ag-btn is-ghost" onClick={() => { setSheet(null); setItems([]); }}>{t("Chiudi", "Close")}</button>}
        </Sheet>
      )}

      {open !== null && shots[open] && (
        <Viewer
          shot={shots[open]}
          index={open}
          total={shots.length}
          slug={slug}
          guestKey={key}
          name={name}
          onName={keepName}
          reactions={reactions}
          t={t}
          en={en}
          onClose={() => setOpen(null)}
          onPrev={open > 0 ? () => setOpen(open - 1) : undefined}
          onNext={open < shots.length - 1 ? () => setOpen(open + 1) : undefined}
          onLike={(on) => toggleLike(shots[open], on)}
          onNotes={(n) => setShots((x) => x.map((y, i) => (i === open ? { ...y, notes: n } : y)))}
          onRemove={shots[open].mine ? () => removeMine(shots[open]) : undefined}
          say={say}
        />
      )}

      {toast && <div className="ag-toast" role="status">{toast}</div>}
    </main>
  );
}

// Foglio che sale dal basso (nome, avanzamento del caricamento). Senza onClose non si chiude (caricamento in corso).
function Sheet({ children, onClose, label }: { children: React.ReactNode; onClose?: () => void; label: string }) {
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="ag-dim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <section className="ag-sheet" role="dialog" aria-modal="true" aria-label={label}>
        <span className="ag-grab" aria-hidden="true" />
        {children}
      </section>
    </div>
  );
}

// Foto aperta: montata su carta come una stampa, con chi l'ha scattata, il mi piace (anche con doppio tocco), la
// dedica, lo scarica e, sotto, le dediche degli invitati. Si scorre col dito, con le frecce o con i pulsanti.
function Viewer({ shot, index, total, slug, guestKey, name, onName, reactions, t, en, onClose, onPrev, onNext, onLike, onNotes, onRemove, say }: {
  shot: Shot; index: number; total: number; slug: string; guestKey: string; name: string; onName: (n: string) => void; reactions: boolean; t: T; en: boolean;
  onClose: () => void; onPrev?: () => void; onNext?: () => void; onLike: (on?: boolean) => void; onNotes: (n: number) => void; onRemove?: () => void; say: (m: string) => void;
}) {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [draft, setDraft] = useState("");
  const [who, setWho] = useState(name);
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [burst, setBurst] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const lastTap = useRef(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => { setWho(name); }, [name]);
  useEffect(() => {
    setNotes(null); setWriting(false); setErr(""); setDraft("");
    box.current?.scrollTo({ top: 0 });
    if (!reactions) return;
    let live = true;
    fetch(`/api/public/albums/${slug}/photos/${shot.id}/notes?key=${guestKey}`).then((r) => (r.ok ? r.json() : { notes: [] })).then((d: { notes: Note[] }) => { if (live) setNotes(d.notes); }).catch(() => { if (live) setNotes([]); });
    return () => { live = false; };
  }, [shot.id, slug, guestKey, reactions]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("textarea, input")) return;
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") onPrev?.();
      else if (e.key === "ArrowRight") onNext?.();
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; };
  }, [onClose, onPrev, onNext]);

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
    say(t("Dedica lasciata. Grazie!", "Message left. Thank you!"));
  }
  async function removeNote(id: string) {
    const res = await fetch(`/api/public/albums/${slug}/notes/${id}?key=${guestKey}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) return;
    const next = (notes ?? []).filter((x) => x.id !== id);
    setNotes(next); onNotes(next.length);
  }
  const doubleLike = () => { if (!reactions) return; if (!shot.liked) onLike(true); setBurst((b) => b + 1); };
  const when = new Intl.DateTimeFormat(en ? "en-GB" : "it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(shot.createdAt));
  const likes = shot.likes ?? 0;

  return (
    <div className="agv" role="dialog" aria-modal="true" aria-label={t(`Foto di ${shot.guestName}`, `Photo by ${shot.guestName}`)} ref={box}>
      <div className="agv-top">
        <button type="button" className="agv-ico" onClick={onClose} aria-label={t("Torna all'album", "Back to the album")}><X size={22} /></button>
        <b>{t(`${index + 1} di ${total}`, `${index + 1} of ${total}`)}</b>
        <a className="agv-ico" href={`${shot.url}?download=1`} aria-label={t("Scarica la foto", "Download the photo")}><Download size={20} /></a>
      </div>

      <div className="agv-mat">
        <div className="agv-pic" onDoubleClick={doubleLike}
          onTouchStart={(e) => { const p = e.touches[0]; start.current = p ? { x: p.clientX, y: p.clientY } : null; }}
          onTouchEnd={(e) => {
            const s = start.current; const p = e.changedTouches[0]; start.current = null;
            if (!s || !p) return;
            const dx = p.clientX - s.x; const dy = p.clientY - s.y;
            if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) { if (dx > 0) onPrev?.(); else onNext?.(); return; }
            if (Math.abs(dx) < 10 && Math.abs(dy) < 10) { const now = Date.now(); if (now - lastTap.current < 320) { e.preventDefault(); lastTap.current = 0; doubleLike(); } else lastTap.current = now; }
          }}>
          <img key={shot.url} src={shot.url} alt="" style={{ backgroundImage: `url(${shot.thumb})` }} />
          {burst > 0 && <Heart key={burst} className="agv-burst" fill="currentColor" aria-hidden="true" />}
        </div>
        <div className="agv-credit"><span>{t("Scattata da", "Taken by")} <b>{shot.guestName}</b></span><span>{when}</span></div>
      </div>

      <div className="agv-acts">
        {reactions && <button type="button" className={`agv-btn agv-like${shot.liked ? " is-on" : ""}`} aria-pressed={!!shot.liked} onClick={() => onLike(!shot.liked)}><Heart size={18} aria-hidden="true" />{t("Mi piace", "Like")}<small>{likes}</small></button>}
        {reactions && <button type="button" className="agv-btn" onClick={() => setWriting((w) => !w)}><PenLine size={18} aria-hidden="true" />{t("Dedica", "Message")}</button>}
        {onRemove && <button type="button" className="agv-btn is-danger" onClick={onRemove} aria-label={t("Togli la foto", "Remove the photo")}><Trash2 size={18} aria-hidden="true" /></button>}
      </div>

      {reactions && (
        <section className="agv-book" aria-label={t("Dediche", "Messages")}>
          <h3>{t("Dediche", "Messages")}</h3>
          {notes === null ? <p className="agv-soft">{t("Carico…", "Loading…")}</p> : notes.length === 0 && !writing ? <p className="agv-soft">{t("Ancora nessuna dedica. Lasciane una agli sposi!", "No messages yet. Leave one for the hosts!")}</p> : (
            notes.map((n) => <blockquote key={n.id}>{n.body}<cite>{n.name}{n.mine && <> · <button type="button" onClick={() => removeNote(n.id)}>{t("togli", "remove")}</button></>}</cite></blockquote>)
          )}
          {writing ? (
            <form className="agv-form" onSubmit={addNote}>
              {!name && <input value={who} onChange={(e) => setWho(e.target.value)} maxLength={60} placeholder={t("Il tuo nome", "Your name")} autoComplete="name" required aria-label={t("Il tuo nome", "Your name")} />}
              <textarea value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={280} placeholder={t("Scrivi qualcosa di bello", "Write something lovely")} autoFocus required aria-label={t("Dedica", "Message")} />
              <div><span>{err || `${draft.length}/280`}</span><button type="submit" className="agv-btn is-main" disabled={busy || !draft.trim() || !who.trim()}>{busy ? t("Invio…", "Sending…") : t("Lascia la dedica", "Leave the message")}</button></div>
            </form>
          ) : <small className="agv-soft">{t("Doppio tocco sulla foto per un mi piace.", "Double-tap the photo to like it.")}</small>}
        </section>
      )}

      <div className="agv-nav">
        <button type="button" className="agv-btn is-flat" onClick={onPrev} disabled={!onPrev}><ChevronLeft size={18} aria-hidden="true" />{t("Precedente", "Previous")}</button>
        <button type="button" className="agv-btn is-flat" onClick={onNext} disabled={!onNext}>{t("Successiva", "Next")}<ChevronRight size={18} aria-hidden="true" /></button>
      </div>
    </div>
  );
}
