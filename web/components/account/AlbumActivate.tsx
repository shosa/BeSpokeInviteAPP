"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, ImagePlus, Mail, PenLine } from "lucide-react";
import { EVENT_TYPES, eventPhrases, type EventType } from "@inviteme/shared";
import { DatePicker } from "@/components/ui/DatePicker";
import "@/components/album/album.css";
import { uploadAlbumCover } from "@/components/album/image";

type Item = { id: string; title: string };
type Source = "invitation" | "planner" | "manual";

// Attivazione dell'album fotografico: si collega a un invito o a un planner (nome, data e luogo arrivano da lì),
// oppure si scrivono i dati dell'evento. Poi si apre il cruscotto dell'album.
export function AlbumActivate({ orderId, invitations, planners, lang }: { orderId: string; invitations: Item[]; planners: Item[]; lang: "it" | "en" }) {
  const en = lang === "en";
  const t = (it: string, eng: string) => (en ? eng : it);
  const router = useRouter();
  const [source, setSource] = useState<Source>(invitations.length ? "invitation" : planners.length ? "planner" : "manual");
  const [invitationId, setInvitationId] = useState(invitations[0]?.id ?? "");
  const [plannerId, setPlannerId] = useState(planners[0]?.id ?? "");
  const [eventType, setEventType] = useState<EventType>("wedding");
  const [title, setTitle] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [venue, setVenue] = useState("");
  const [busy, setBusy] = useState(false);
  const [cover, setCover] = useState<File | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ready = source === "invitation" ? Boolean(invitationId) : source === "planner" ? Boolean(plannerId) : Boolean(title.trim());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const body = source === "invitation" ? { orderId, invitationId } : source === "planner" ? { orderId, plannerId } : { orderId, title, eventDate: eventDate || undefined, venue, eventType };
    const res = await fetch("/api/albums/claim", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const out = (await res.json().catch(() => ({}))) as { error?: string; albumId?: string };
    if (!res.ok || !out.albumId) {
      setBusy(false);
      return setError(out.error ?? t("Non è stato possibile aprire l'album. Riprova.", "Could not open the album. Try again."));
    }
    // La copertina si carica dopo, sull'album appena creato: se non riesce, l'album c'è comunque e la si cambia dalle impostazioni.
    if (cover) {
      const up = await uploadAlbumCover(out.albumId, cover, en);
      if (up.error) setError(up.error);
    }
    router.push(`/album/${out.albumId}?nuovo=1`);
  }

  const OPTIONS: { id: Source; icon: typeof Mail; title: string; text: string; disabled: boolean }[] = [
    { id: "invitation", icon: Mail, title: t("Collega a un invito", "Link to an invitation"), text: invitations.length ? t("Nomi, data e luogo arrivano dall'invito", "Names, date and venue come from the invitation") : t("Non hai ancora inviti attivi", "You have no active invitations yet"), disabled: !invitations.length },
    { id: "planner", icon: BookOpen, title: t("Collega a un planner", "Link to a planner"), text: planners.length ? t("I dati arrivano dal planner", "The details come from the planner") : t("Non hai ancora planner", "You have no planners yet"), disabled: !planners.length },
    { id: "manual", icon: PenLine, title: t("Scrivi i dati dell'evento", "Write the event details"), text: t("Nome, data e luogo, a mano", "Name, date and venue, by hand"), disabled: false },
  ];

  return (
    <form className="alb-act" onSubmit={submit}>
      <div className="alb-act-opts" role="radiogroup" aria-label={t("Da dove partire", "Where to start")}>
        {OPTIONS.map((o) => {
          const Icon = o.icon;
          return (
            <button key={o.id} type="button" role="radio" aria-checked={source === o.id} disabled={o.disabled} className={`alb-act-opt${source === o.id ? " is-on" : ""}`} onClick={() => setSource(o.id)}>
              <span className="alb-act-ico"><Icon size={20} aria-hidden="true" /></span>
              <b>{o.title}</b>
              <small>{o.text}</small>
            </button>
          );
        })}
      </div>

      {source === "invitation" && (
        <label className="demo-field">
          <span>{t("Invito", "Invitation")}</span>
          <select value={invitationId} onChange={(e) => setInvitationId(e.target.value)}>
            {invitations.map((i) => <option key={i.id} value={i.id}>{i.title || t("Invito senza titolo", "Untitled invitation")}</option>)}
          </select>
        </label>
      )}
      {source === "planner" && (
        <label className="demo-field">
          <span>Planner</span>
          <select value={plannerId} onChange={(e) => setPlannerId(e.target.value)}>
            {planners.map((p) => <option key={p.id} value={p.id}>{p.title || t("Planner senza titolo", "Untitled planner")}</option>)}
          </select>
        </label>
      )}
      {source === "manual" && (
        <div className="alb-act-fields">
          <label className="demo-field">
            <span>{t("Tipo di evento", "Event type")}</span>
            <select value={eventType} onChange={(e) => setEventType(e.target.value as EventType)}>
              {EVENT_TYPES.map((x) => <option key={x.id} value={x.id}>{en ? x.labelEn : x.label}</option>)}
            </select>
          </label>
          <label className="demo-field">
            <span>{eventPhrases(eventType, lang).names}</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={eventPhrases(eventType, lang).namesHint} maxLength={120} required />
          </label>
          <DatePicker label={t("Data (facoltativa)", "Date (optional)")} value={eventDate} onChange={setEventDate} lang={lang} />
          <label className="demo-field">
            <span>{t("Luogo (facoltativo)", "Venue (optional)")}</span>
            <input value={venue} onChange={(e) => setVenue(e.target.value)} placeholder="Villa Aurelia, Roma" maxLength={160} />
          </label>
        </div>
      )}
      <label className="alb-act-cover">
        <span className="alb-cover-prev">{coverUrl ? <img src={coverUrl} alt="" /> : <ImagePlus size={22} aria-hidden="true" />}</span>
        <div>
          <b>{t("Foto di copertina (facoltativa)", "Cover photo (optional)")}</b>
          <small>{t("La vedono gli ospiti quando aprono la pagina dell'album.", "Guests see it when they open the album page.")}</small>
        </div>
        <span className="btn outline small">{cover ? t("Cambia", "Change") : t("Scegli", "Choose")}</span>
        <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0] ?? null; setCover(f); setCoverUrl(f ? URL.createObjectURL(f) : null); }} />
      </label>
      <p className="hint">{t("Potrai cambiare tutto anche dopo, dalle impostazioni dell'album.", "You can change everything later, from the album settings.")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="submit" className="btn solid" disabled={busy || !ready}>{busy ? t("Apro l'album…", "Opening the album…") : t("Apri l'album", "Open the album")}</button>
    </form>
  );
}
