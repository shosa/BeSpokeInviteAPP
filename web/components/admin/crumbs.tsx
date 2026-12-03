"use client";

import { createContext, useContext, useEffect, useRef } from "react";

// Percorso dettagliato della console: le schede (cliente, evento, invito, ordine, planner, album) dicono alla testata
// dove ci si trova, es. «CRM / Eventi / Giulia Rossi / Giulia & Matteo». Ogni livello con `go` si può cliccare.
export type Crumb = { label: string; go?: () => void };
export const CrumbCtx = createContext<(c: Crumb[] | null) => void>(() => undefined);

export function useCrumbs(crumbs: Crumb[] | null) {
  const set = useContext(CrumbCtx);
  const ref = useRef(crumbs);
  ref.current = crumbs;
  const key = crumbs ? crumbs.map((c) => c.label).join("\u0000") : "";
  useEffect(() => {
    set(ref.current);
  }, [key, set]);
  useEffect(() => () => set(null), [set]);
}
