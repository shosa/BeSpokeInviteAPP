"use client";

import { useEffect, useState, type SyntheticEvent } from "react";
import { Switch } from "@/components/ui/Switch";
import { ArrowLeft } from "lucide-react";
import { useT } from "@/lib/lang";

// Anteprima del template dentro un telefono, in un modale. La busta è attiva di default, come nel builder.
// Nasconde la scrollbar dentro l'anteprima: la pagina resta scorrevole con la rotella e il dito, senza la barra.
// L'anteprima è sullo stesso sito, quindi il suo documento è accessibile.
function hideScrollbar(e: SyntheticEvent<HTMLIFrameElement>) {
  try {
    const doc = e.currentTarget.contentDocument;
    if (!doc || doc.getElementById("hide-scrollbar")) return;
    const style = doc.createElement("style");
    style.id = "hide-scrollbar";
    style.textContent = "html,body{scrollbar-width:none;-ms-overflow-style:none}::-webkit-scrollbar{display:none}";
    doc.head.appendChild(style);
  } catch {
    /* documento non accessibile: la barra resta */
  }
}

// std: template Save the date, senza busta: niente interruttore e niente testo sulla busta.
export function ThemePreview({ themeId, themeName, onClose, onChoose, std = false }: { themeId: string; themeName: string; onClose: () => void; onChoose: () => void; std?: boolean }) {
  const t = useT();
  const [cover, setCover] = useState(!std);
  const src = `/api/themes/${encodeURIComponent(themeId)}/anteprima?cover=${cover ? 1 : 0}`;

  // Pagina dietro bloccata mentre l'anteprima è aperta. Su iPhone, senza blocco, il tocco sull'invito diventava uno
  // scorrimento della pagina sotto e «Tocca per aprire» non arrivava alla busta. Il body fisso tiene la posizione.
  useEffect(() => {
    const y = window.scrollY;
    const html = document.documentElement;
    const body = document.body;
    const prev = { html: html.style.overflow, body: body.style.cssText };
    html.style.overflow = "hidden";
    body.style.cssText += `;overflow:hidden;position:fixed;top:-${y}px;left:0;right:0;width:100%;overscroll-behavior:none;`;
    return () => {
      html.style.overflow = prev.html;
      body.style.cssText = prev.body;
      window.scrollTo(0, y);
    };
  }, []);

  return (
    <div className="demo-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="demo-modal tp-modal" role="dialog" aria-modal="true" aria-label={`${t("Anteprima", "Preview")} ${themeName}`}>
        {/* Telefono: l'anteprima è a tutto schermo, con «indietro» galleggiante in alto a sinistra. */}
        <button type="button" className="tp-back" onClick={onClose}><ArrowLeft size={18} aria-hidden="true" /><span>{t("Indietro", "Back")}</span></button>
        <header className="tp-head">
          <div>
            <span className="claim-kicker">{t("Anteprima", "Preview")}</span>
            <h2>{themeName}</h2>
          </div>
          <button type="button" className="link" onClick={onClose}>{t("Chiudi", "Close")}</button>
        </header>
        <div className="tp-body">
          <div className="tp-phone">
            <iframe title={`${t("Anteprima di", "Preview of")} ${themeName}`} src={src} onLoad={hideScrollbar} />
          </div>
          <div className="tp-side">
            {std ? (
              <p className="hint">{t("Una pagina sola, animata: foto, nomi, data e conto alla rovescia. Testi e foto li cambi tu nel builder.", "A single animated page: photo, names, date and countdown. You change texts and photos in the builder.")}</p>
            ) : (
              <>
                <label className="tp-toggle">
                  <span>{t("Busta", "Envelope")}</span>
                  <Switch checked={cover} onChange={setCover} ariaLabel={t("Mostra la busta", "Show the envelope")} />
                </label>
                <p className="hint">{t("Con la busta l'invito si apre come una lettera. Premi l'interruttore per vederlo senza busta.", "With the envelope the invitation opens like a letter. Use the switch to see it without the envelope.")}</p>
              </>
            )}
            <button type="button" className="btn solid" onClick={onChoose}>{t("Scegli questo template", "Choose this template")}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
