"use client";

import { useEffect, useState } from "react";
import { LayoutGrid, List } from "lucide-react";
import { useLang } from "@/lib/lang";

// Vista di un elenco della console: righe (di base) o schede. La scelta resta nel browser, per elenco.
export type ViewMode = "grid" | "rows";

export function useViewMode(key: string, initial: ViewMode = "rows"): [ViewMode, (v: ViewMode) => void] {
  const [mode, setMode] = useState<ViewMode>(initial);
  useEffect(() => {
    try {
      const v = localStorage.getItem(`console-view2:${key}`);
      if (v === "grid" || v === "rows") setMode(v);
    } catch { /* niente memoria nel browser: resta la vista di base */ }
  }, [key]);
  const set = (v: ViewMode) => {
    setMode(v);
    try { localStorage.setItem(`console-view2:${key}`, v); } catch { /* ignorato */ }
  };
  return [mode, set];
}

export function ViewSwitch({ mode, onChange }: { mode: ViewMode; onChange: (v: ViewMode) => void }) {
  const en = useLang() === "en";
  return (
    <div className="vsw" role="radiogroup" aria-label={en ? "View" : "Vista"}>
      <button type="button" role="radio" aria-checked={mode === "grid"} className={mode === "grid" ? "is-on" : ""} onClick={() => onChange("grid")} title={en ? "Cards" : "Schede"}><LayoutGrid size={15} aria-hidden="true" /><span className="sr-only">{en ? "Cards" : "Schede"}</span></button>
      <button type="button" role="radio" aria-checked={mode === "rows"} className={mode === "rows" ? "is-on" : ""} onClick={() => onChange("rows")} title={en ? "Rows" : "Righe"}><List size={15} aria-hidden="true" /><span className="sr-only">{en ? "Rows" : "Righe"}</span></button>
    </div>
  );
}
