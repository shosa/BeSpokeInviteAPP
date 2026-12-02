"use client";

import { ThemeLivePreview } from "./ThemeLivePreview";
import { useEffect, useMemo, useRef, useState } from "react";
import { GalleryHorizontal, LayoutGrid, Lock, Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { EVENT_TYPES, type EventType, type TemplateCategory, type ThemeManifest } from "@inviteme/shared";
import { LibraryIcon } from "@/components/planner/PlannerIcon";
import { TemplateCarousel } from "@/components/TemplateCarousel";
import { ThemePreview } from "@/components/ThemePreview";
import { CreatingOverlay } from "@/components/CreatingOverlay";
import { useLang } from "@/lib/lang";
import { themeCopy } from "@/lib/catalogCopy";

// Attivazione di un acquisto: il cliente sceglie il template e il suo invito nasce con quello.
// locked: template Premium che l'invito base non può scegliere (si vedono con il lucchetto).
export function ActivateTemplate({ orderId, templates, locked = [], categories = [], themeCategories = {}, initialEventType }: { orderId: string; templates: ThemeManifest[]; locked?: string[]; categories?: TemplateCategory[]; themeCategories?: Record<string, string[]>; initialEventType?: string }) {
  const router = useRouter();
  const lang = useLang();
  const t = (it: string, en: string) => (lang === "en" ? en : it);
  const lockedSet = new Set(locked);
  // Invito di uno studio Pro: il tipo di evento del cliente è già scelto (si può cambiare).
  // Pagina di attivazione di un Save the date: i template sono tutti Save the date.
  const isStd = templates.length > 0 && templates.every((x) => x.kind === "savethedate");
  const [eventType, setEventType] = useState<EventType | null>((EVENT_TYPES.find((x) => x.id === initialEventType)?.id as EventType | undefined) ?? null);
  // Categoria sfogliata: «Tutti» o una categoria della console. Cambiandola, si sceglie il primo template disponibile.
  const [category, setCategory] = useState<string>("");
  const visible = useMemo(() => (category ? templates.filter((x) => themeCategories[x.id]?.includes(category)) : templates), [category, templates, themeCategories]);
  function pickCategory(id: string) {
    setCategory(id);
    const list = id ? templates.filter((x) => themeCategories[x.id]?.includes(id)) : templates;
    if (!list.some((x) => x.id === themeId)) setThemeId(list.find((x) => !lockedSet.has(x.id))?.id ?? list[0]?.id ?? "");
  }
  const [themeId, setThemeId] = useState(templates.find((x) => !lockedSet.has(x.id))?.id ?? "");
  const [previewOpen, setPreviewOpen] = useState(false);
  // Vista della scelta: carosello (di serie) o griglia (2 colonne al telefono, 4-6 al computer). Si ricorda nel browser.
  const [view, setView] = useState<"slider" | "grid">("slider");
  useEffect(() => {
    try { if (localStorage.getItem("act-view") === "grid") setView("grid"); } catch { /* memoria del browser non disponibile */ }
  }, []);
  function pickView(v: "slider" | "grid") {
    setView(v);
    try { localStorage.setItem("act-view", v); } catch { /* niente */ }
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const selected = templates.find((x) => x.id === themeId);
  // «Crea» senza tipo di evento: messaggio sotto il pulsante e la scelta del tipo torna in vista, evidenziata.
  const [missingType, setMissingType] = useState(false);
  const typeRef = useRef<HTMLDivElement>(null);

  async function create() {
    if (!eventType) {
      setMissingType(true);
      typeRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setBusy(true);
    setError(null);
    const res = await fetch("/api/account/claim", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId, themeId, eventType }) });
    const body = (await res.json().catch(() => ({}))) as { error?: string; invitationId?: string };
    if (!res.ok || !body.invitationId) {
      setBusy(false);
      return setError(body.error ?? t("Non è stato possibile creare l'invito. Riprova.", "The invitation could not be created. Please try again."));
    }
    // La barra arriva in fondo, poi si apre l'editor (l'attesa continua finché la pagina nuova non è pronta).
    setDone(true);
    router.push(`/editor/${body.invitationId}`);
  }

  return (
    <div className="act">
      {/* Tipo di evento: si sceglie prima del template e resta salvato nell'invito (testi di partenza, planner). */}
      <div ref={typeRef} className={`act-type${missingType && !eventType ? " is-missing" : ""}`} role="radiogroup" aria-label={t("Tipo di evento", "Event type")}>
        <span className="act-kicker">{t("Che evento è?", "What's the event?")}</span>
        <div className="act-type-list">
          {EVENT_TYPES.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={eventType === x.id} className={`act-type-chip${eventType === x.id ? " is-on" : ""}`} onClick={() => { setEventType(x.id); setMissingType(false); }}>
              {lang === "en" ? x.labelEn : x.label}
            </button>
          ))}
        </div>
      </div>
      {categories.length > 0 && (
        <div className="act-cats" role="tablist" aria-label={t("Categorie di template", "Template categories")}>
          {[{ id: "", name: "Tutti", nameEn: "All", icon: "sparkles" }, ...categories].map((c) => {
            const n = c.id ? templates.filter((x) => themeCategories[x.id]?.includes(c.id)).length : templates.length;
            return (
              <button key={c.id || "all"} type="button" role="tab" aria-selected={category === c.id} className={`act-cat${category === c.id ? " is-on" : ""}`} onClick={() => pickCategory(c.id)}>
                <LibraryIcon icon={c.icon} size={18} /><span>{lang === "en" ? c.nameEn : c.name}</span><b>{n}</b>
              </button>
            );
          })}
        </div>
      )}
      <div className="act-views" role="group" aria-label={t("Vista dei template", "Template view")}>
        <button type="button" className={`act-view${view === "slider" ? " is-on" : ""}`} aria-pressed={view === "slider"} aria-label={t("Vista a carosello", "Carousel view")} title={t("Carosello", "Carousel")} onClick={() => pickView("slider")}><GalleryHorizontal size={18} aria-hidden="true" /></button>
        <button type="button" className={`act-view${view === "grid" ? " is-on" : ""}`} aria-pressed={view === "grid"} aria-label={t("Vista a griglia", "Grid view")} title={t("Griglia", "Grid")} onClick={() => pickView("grid")}><LayoutGrid size={18} aria-hidden="true" /></button>
      </div>
      {visible.length > 0 ? (
        view === "grid" ? (
          <ul className="act-grid" aria-label="Template">
            {visible.map((x) => {
              const on = x.id === themeId;
              const isLocked = lockedSet.has(x.id);
              const name = themeCopy(x, lang);
              return (
                <li key={x.id}>
                  <button
                    type="button"
                    className={`act-grid-item${on ? " is-on" : ""}${isLocked ? " is-locked" : ""}`}
                    aria-pressed={on}
                    aria-disabled={isLocked || undefined}
                    title={isLocked ? t("Premium · non incluso nell'invito base", "Premium · not included in the basic invitation") : name}
                    onClick={() => { if (!isLocked) setThemeId(x.id); }}
                  >
                    <span className="act-grid-phone" style={{ background: x.themeColor }}>
                      {x.kind === "savethedate" ? <ThemeLivePreview themeId={x.id} lang={lang === "en" ? "en" : "it"} /> : x.envelope?.poster && <img src={`/api/themes/${encodeURIComponent(x.id)}/cover.jpg`} alt="" loading="lazy" decoding="async" draggable={false} />}
                      {isLocked && <span className="act-grid-badge"><Lock size={13} aria-hidden="true" /> Premium</span>}
                      {on && <span className="act-grid-badge is-on"><Check size={13} aria-hidden="true" /> {t("Scelto", "Chosen")}</span>}
                    </span>
                    <span className="act-grid-name">{name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <TemplateCarousel key={category} templates={visible} selectedId={themeId} onSelect={setThemeId} label="Template" lang={lang} size="lg" autoplay={false} locked={lockedSet} />
        )
      ) : (
        <p className="hint">{t("Nessun template disponibile al momento.", "No templates available right now.")}</p>
      )}
      <div className="act-bar">
        <div>
          <span className="act-kicker">{t("Template scelto", "Chosen template")}</span>
          <strong>{selected ? themeCopy(selected, lang) : "—"}</strong>
        </div>
        <div className="act-actions">
          <button type="button" className="btn outline" disabled={!selected} onClick={() => setPreviewOpen(true)}>{t("Anteprima", "Preview")}</button>
          <button type="button" className="btn solid" disabled={busy || !themeId} onClick={create}>{isStd ? (busy ? t("Creo il tuo Save the date…", "Creating your save the date…") : t("Crea il Save the date", "Create the save the date")) : busy ? t("Creo il tuo invito…", "Creating your invitation…") : t("Crea il tuo invito", "Create your invitation")}</button>
        </div>
      </div>
      {missingType && !eventType && <p className="act-missing" role="alert">{isStd ? t("Scegli prima che evento è (in alto): matrimonio, compleanno, altro… Poi premi di nuovo «Crea il Save the date».", "First choose what the event is (at the top): wedding, birthday, other… Then press «Create the save the date» again.") : t("Scegli prima che evento è (in alto): matrimonio, compleanno, altro… Poi premi di nuovo «Crea il tuo invito».", "First choose what the event is (at the top): wedding, birthday, other… Then press «Create your invitation» again.")}</p>}
      <p className="hint act-hint-foot">{t("Il template è solo il punto di partenza: testi, foto, colori e musica si cambiano nel builder.", "The template is just the starting point: texts, photos, colours and music can all be changed in the builder.")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      {busy && <CreatingOverlay done={done} />}
      {previewOpen && selected && <ThemePreview std={selected.kind === "savethedate"} themeId={selected.id} themeName={themeCopy(selected, lang)} onClose={() => setPreviewOpen(false)} onChoose={() => setPreviewOpen(false)} />}
    </div>
  );
}
