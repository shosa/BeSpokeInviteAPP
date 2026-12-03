"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ExternalLink, Film, ImageIcon, Loader2, Mail, RotateCcw, Upload, X } from "lucide-react";
import type { Lang } from "@/lib/ui";
import "./admin-assets.css";

type Slot = { key: string; kind: "video" | "image"; role: string; original: string; override: string | null };
type Info = {
  themeId: string;
  themeName: string;
  isStd: boolean;
  themeEnvelope: "video" | "drawn";
  envelope: { video: string | null; poster: string | null } | null;
  slots: Slot[];
  parked: { themeId: string; count: number }[];
};

const ROLE_EN: Record<string, string> = {
  "Busta (video)": "Envelope (video)",
  "Busta: immagine iniziale": "Envelope: first frame",
  "Video di sfondo dell'intestazione": "Header background video",
  "Video di sfondo della pagina": "Page background video",
  "Grafica del template": "Template graphic",
  "Video del template": "Template video",
  "Immagine del template": "Template image",
};

// Pannello del builder admin: i file del template che la pagina di questo invito usa, ciascuno sostituibile con un
// file caricato solo per questo invito, più la busta-video su misura. Le sostituzioni valgono subito anche online.
export function AdminAssets({ invitationId, lang, onClose, onChanged }: { invitationId: string; lang: Lang; onClose: () => void; onChanged: (x: { ownEnvelope: boolean }) => void }) {
  const en = lang === "en";
  const t = (it: string, eng: string) => (en ? eng : it);
  const [info, setInfo] = useState<Info | null>(null);
  const [failed, setFailed] = useState(false);
  // Elemento in caricamento: percentuale dell'invio, poi «conversione» finché il server non risponde.
  const [busy, setBusy] = useState<{ slot: string; pct: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<{ slot: string; kind: "video" | "image" } | null>(null);
  const base = `/api/admin/invitations/${invitationId}/assets`;

  useEffect(() => {
    fetch(base)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setInfo)
      .catch(() => setFailed(true));
  }, [base]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  function applied(next: Info) {
    setInfo(next);
    onChanged({ ownEnvelope: Boolean(next.envelope?.video) });
  }

  function pick(slot: string, kind: "video" | "image") {
    if (busy) return;
    target.current = { slot, kind };
    if (input.current) {
      input.current.accept = kind === "video" ? "video/mp4,video/quicktime,video/webm,video/x-matroska" : "image/jpeg,image/png,image/webp,image/heic,image/heif";
      input.current.click();
    }
  }

  // XMLHttpRequest e non fetch: serve l'avanzamento dell'invio (un video può pesare decine di MB).
  function upload(file: File) {
    const tg = target.current;
    if (!tg) return;
    setBusy({ slot: tg.slot, pct: 0 });
    const form = new FormData();
    form.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${base}?slot=${encodeURIComponent(tg.slot)}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) setBusy({ slot: tg.slot, pct: Math.round((e.loaded / e.total) * 100) }); };
    xhr.onload = () => {
      setBusy(null);
      let out: Partial<Info> & { error?: string } = {};
      try { out = JSON.parse(xhr.responseText); } catch { /* risposta non JSON */ }
      if (xhr.status >= 200 && xhr.status < 300 && out.slots) {
        applied(out as Info);
        toast.success(t("File sostituito: vale già anche sulla pagina online.", "File replaced: it is already live on the published page."));
      } else toast.error(out.error ?? t("Caricamento non riuscito", "Upload failed"));
    };
    xhr.onerror = () => { setBusy(null); toast.error(t("Connessione assente", "No connection")); };
    xhr.send(form);
  }

  async function reset(slot: string) {
    if (busy) return;
    setBusy({ slot, pct: 100 });
    const res = await fetch(`${base}?slot=${encodeURIComponent(slot)}`, { method: "DELETE" });
    setBusy(null);
    if (!res.ok) return toast.error(t("Operazione non riuscita", "Something went wrong"));
    applied(await res.json());
    toast.success(t("Ripristinato il file del template.", "Template file restored."));
  }

  const status = (slot: string) => busy?.slot === slot ? (busy.pct < 100 ? `${t("Invio", "Uploading")} ${busy.pct}%` : t("Conversione…", "Converting…")) : null;
  const fileName = (key: string) => key.replace(/^assets\//, "");

  return (
    <div className="aa-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <aside className="aa" role="dialog" aria-modal="true" aria-labelledby="aa-title">
        <header className="aa-head">
          <div>
            <p className="aa-kicker">ADMIN · {info?.themeName ?? t("Template", "Template")}</p>
            <h2 id="aa-title">{t("File del template", "Template files")}</h2>
          </div>
          <button type="button" className="aa-x" aria-label={t("Chiudi", "Close")} disabled={!!busy} onClick={onClose}><X size={18} /></button>
        </header>
        <p className="aa-lede">{t(
          "Sostituisci per questo invito i file del template: la busta, i video di sfondo, le grafiche. Il cliente non li vede tra le sue opzioni e non li perde salvando; valgono subito anche sulla pagina online. Con almeno una sostituzione il cliente non può più cambiare template dal suo builder.",
          "Replace the template's files for this invitation only: the envelope, background videos, graphics. The customer doesn't see them among their options and won't lose them by saving; they go live immediately. With at least one replacement the customer can no longer change template from their builder.",
        )}</p>

        {failed && <p className="aa-err" role="alert">{t("Non riesco a leggere i file di questo invito.", "Could not load this invitation's files.")}</p>}
        {!info && !failed && <p className="aa-loading"><Loader2 size={16} className="aa-spin" aria-hidden="true" />{t("Carico…", "Loading…")}</p>}

        {info?.envelope && (
          <section className="aa-sec">
            <h3><Mail size={15} aria-hidden="true" />{t("Busta-video su misura", "Custom envelope video")}</h3>
            <p className="aa-hint">{info.themeEnvelope === "video"
              ? t("Prende il posto della busta-video del template.", "Replaces the template's envelope video.")
              : t("Il template ha la busta disegnata: con un video, l'invito si apre con il filmato.", "The template has a drawn envelope: with a video, the invitation opens with the film.")}</p>
            <div className={`aa-row${info.envelope.video ? " is-own" : ""}`}>
              <Thumb kind="video" src={info.envelope.video} />
              <div className="aa-meta">
                <b>{t("Filmato della busta", "Envelope film")}</b>
                <small>{status("@envelope") ?? (info.envelope.video ? t("Su misura per questo invito", "Custom for this invitation") : t("Nessuno: vale la busta del template", "None: the template's envelope is used"))}</small>
                <small className="aa-note">{t("MP4, MOV o WebM, fino a 90 secondi. Muto; l'ultimo fotogramma resta come sfondo.", "MP4, MOV or WebM, up to 90 seconds. Muted; the last frame stays as the background.")}</small>
              </div>
              <div className="aa-acts">
                <button type="button" className="btn solid small" disabled={!!busy} onClick={() => pick("@envelope", "video")}>{busy?.slot === "@envelope" ? <Loader2 size={14} className="aa-spin" aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />}{info.envelope.video ? t("Sostituisci", "Replace") : t("Carica video", "Upload video")}</button>
                {info.envelope.video && <button type="button" className="btn outline small" disabled={!!busy} onClick={() => reset("@envelope")}><RotateCcw size={14} aria-hidden="true" />{t("Togli", "Remove")}</button>}
              </div>
            </div>
            {info.envelope.video && (
              <div className={`aa-row is-sub${info.envelope.poster ? " is-own" : ""}`}>
                <Thumb kind="image" src={info.envelope.poster} />
                <div className="aa-meta">
                  <b>{t("Immagine iniziale (facoltativa)", "First frame (optional)")}</b>
                  <small>{status("@envelopePoster") ?? t("Si vede mentre il video si carica: di solito il primo fotogramma.", "Shown while the video loads: usually the first frame.")}</small>
                </div>
                <div className="aa-acts">
                  <button type="button" className="btn outline small" disabled={!!busy} onClick={() => pick("@envelopePoster", "image")}><Upload size={14} aria-hidden="true" />{info.envelope.poster ? t("Sostituisci", "Replace") : t("Carica", "Upload")}</button>
                  {info.envelope.poster && <button type="button" className="btn outline small" disabled={!!busy} onClick={() => reset("@envelopePoster")}><RotateCcw size={14} aria-hidden="true" /></button>}
                </div>
              </div>
            )}
          </section>
        )}

        {info && (
          <section className="aa-sec">
            <h3><ImageIcon size={15} aria-hidden="true" />{t("File usati dalla pagina", "Files used by the page")} <span className="aa-count">{info.slots.length}</span></h3>
            {info.slots.length === 0 && <p className="aa-hint">{t("Questo template non usa file propri in questo invito.", "This template uses no files of its own in this invitation.")}</p>}
            <ul className="aa-list">
              {info.slots.map((s) => {
                const covered = s.role === "Busta (video)" || s.role === "Busta: immagine iniziale" ? Boolean(info.envelope?.video) : false;
                return (
                  <li key={s.key} className={`aa-row${s.override ? " is-own" : ""}${covered ? " is-covered" : ""}`}>
                    <Thumb kind={s.kind} src={s.override ?? s.original} />
                    <div className="aa-meta">
                      <b>{en ? (ROLE_EN[s.role] ?? s.role) : s.role}{s.override && <span className="aa-badge">{t("Sostituito", "Replaced")}</span>}</b>
                      <small className="aa-file" title={s.key}>{fileName(s.key)}</small>
                      {status(s.key) && <small>{status(s.key)}</small>}
                      {covered && <small className="aa-note">{t("Non usato: c'è la busta-video su misura.", "Not used: the custom envelope video is on.")}</small>}
                    </div>
                    <div className="aa-acts">
                      <a className="aa-ico" href={s.original} target="_blank" rel="noopener" title={t("Apri l'originale", "Open the original")} aria-label={t("Apri l'originale", "Open the original")}><ExternalLink size={14} /></a>
                      <button type="button" className="btn outline small" disabled={!!busy} onClick={() => pick(s.key, s.kind)}>{busy?.slot === s.key ? <Loader2 size={14} className="aa-spin" aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />}{t("Sostituisci", "Replace")}</button>
                      {s.override && <button type="button" className="btn outline small" disabled={!!busy} title={t("Ripristina l'originale", "Restore the original")} aria-label={t("Ripristina l'originale", "Restore the original")} onClick={() => reset(s.key)}><RotateCcw size={14} aria-hidden="true" /></button>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {info && info.parked.length > 0 && (
          <p className="aa-hint aa-parked">{t(
            `Ci sono sostituzioni salvate per altri template (${info.parked.map((p) => p.themeId).join(", ")}): tornano se l'invito torna a quel template.`,
            `There are replacements saved for other templates (${info.parked.map((p) => p.themeId).join(", ")}): they come back if the invitation goes back to that template.`,
          )}</p>
        )}

        <input ref={input} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f); }} />
      </aside>
    </div>
  );
}

function Thumb({ kind, src }: { kind: "video" | "image"; src: string | null }) {
  if (!src) return <span className="aa-thumb is-empty">{kind === "video" ? <Film size={18} aria-hidden="true" /> : <ImageIcon size={18} aria-hidden="true" />}</span>;
  return (
    <span className={`aa-thumb is-${kind}`}>
      {kind === "video"
        ? <><Film size={18} aria-hidden="true" /><video src={src} muted loop playsInline autoPlay preload="metadata" aria-hidden="true" /></>
        : <img src={src} alt="" loading="lazy" />}
    </span>
  );
}
