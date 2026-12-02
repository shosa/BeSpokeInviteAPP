"use client";

import { useEffect, useRef, useState } from "react";

// Anteprima dal vivo di un template (pagina del motore con i dati d'esempio), rimpicciolita per stare nella cornice
// che la contiene. Si usa per i Save the date, che non hanno una busta da mostrare come copertina: si vede la pagina
// vera, con animazioni e conto alla rovescia. Si carica solo quando la cornice entra nello schermo.
const W = 390;
const H = 844;
export function ThemeLivePreview({ themeId, lang }: { themeId: string; lang: "it" | "en" }) {
  const box = useRef<HTMLSpanElement>(null);
  const [scale, setScale] = useState(0);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setScale(Math.max(el.clientWidth / W, el.clientHeight / H));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setVisible(true); io.disconnect(); } }, { rootMargin: "200px" });
    io.observe(el);
    return () => { ro.disconnect(); io.disconnect(); };
  }, []);
  return (
    <span ref={box} className="tlp" aria-hidden="true">
      {visible && scale > 0 && (
        <iframe
          src={`/api/themes/${encodeURIComponent(themeId)}/demo?lang=${lang}`}
          title=""
          tabIndex={-1}
          loading="lazy"
          sandbox="allow-scripts allow-same-origin"
          style={{ width: W, height: H, transform: `translate(-50%, -50%) scale(${scale})` }}
        />
      )}
    </span>
  );
}
