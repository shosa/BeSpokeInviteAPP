"use client";

import { useEffect } from "react";

// Builder di un Save the date: l'interfaccia è la stessa degli inviti, ma deve dire «Save the date» dove dice «invito».
// Qui si sostituiscono le parole nei testi e nelle etichette della pagina (non nei campi dove scrive il cliente),
// anche in quelli che compaiono dopo (modali, avvisi), con le preposizioni giuste: «dell'invito» → «del Save the date».
const A = "['’]"; // apostrofo dritto o tipografico
const RULES: [RegExp, string | ((...m: string[]) => string)][] = [
  [new RegExp(`\\b([Dd])ell${A}invito\\b`, "g"), "$1el Save the date"],
  [new RegExp(`\\b([Aa])ll${A}invito\\b`, "g"), "$1l Save the date"],
  [new RegExp(`\\b([Nn])ell${A}invito\\b`, "g"), "$1el Save the date"],
  [new RegExp(`\\b([Dd])all${A}invito\\b`, "g"), "$1al Save the date"],
  [new RegExp(`\\b([Ss])ull${A}invito\\b`, "g"), "$1ul Save the date"],
  [new RegExp(`\\bL${A}invito\\b`, "g"), "Il Save the date"],
  [new RegExp(`\\bl${A}invito\\b`, "g"), "il Save the date"],
  [/\b([Dd])egli inviti\b/g, "$1ei Save the date"],
  [/\bGli inviti\b/g, "I Save the date"],
  [/\bgli inviti\b/g, "i Save the date"],
  [/\b[Ii]nvit[oi]\b/g, "Save the date"],
  [/\bINVIT[OI]\b/g, "SAVE THE DATE"],
  [/\b([Aa])n invitation\b/g, "$1 save the date"],
  [/\bInvitations\b/g, "Save the dates"],
  [/\binvitations\b/g, "save the dates"],
  [/\bInvitation\b/g, "Save the date"],
  [/\binvitation\b/g, "save the date"],
];
const ATTRS = ["aria-label", "title", "placeholder", "data-label"];
const HINT = /invit/i;

function swap(text: string): string {
  if (!HINT.test(text)) return text;
  let out = text;
  for (const [re, to] of RULES) out = out.replace(re, to as string);
  return out;
}

// Campi del cliente e aree che non vanno toccate (testi scritti da chi usa il builder, anteprima).
const SKIP = "input, textarea, [contenteditable], iframe, script, style, [data-noswap]";

function fixAttrs(el: Element) {
  // dei campi si traduce solo il suggerimento (placeholder), mai il contenuto
  if (el.closest("[contenteditable], [data-noswap]")) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v && HINT.test(v)) {
      const next = swap(v);
      if (next !== v) el.setAttribute(a, next);
    }
  }
}

function fixNode(node: Node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const parent = node.parentElement;
    if (!parent || parent.closest(SKIP)) return;
    const next = swap(node.nodeValue ?? "");
    if (next !== node.nodeValue) node.nodeValue = next;
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as Element;
  fixAttrs(el);
  el.querySelectorAll(ATTRS.map((a) => `[${a}]`).join(",")).forEach(fixAttrs);
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (t) => (t.parentElement && !t.parentElement.closest(SKIP) && HINT.test(t.nodeValue ?? "") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
  });
  const texts: Node[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n);
  texts.forEach((t) => { const next = swap(t.nodeValue ?? ""); if (next !== t.nodeValue) t.nodeValue = next; });
}

export function useNounSwap(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    fixNode(document.body);
    let queued = new Set<Node>();
    let frame = 0;
    const flush = () => {
      frame = 0;
      const todo = queued;
      queued = new Set();
      todo.forEach((n) => { if (n.isConnected) fixNode(n); });
    };
    const obs = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === "characterData") queued.add(m.target);
        else if (m.type === "attributes") queued.add(m.target);
        else m.addedNodes.forEach((n) => queued.add(n));
      }
      if (!frame) frame = requestAnimationFrame(flush);
    });
    obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    return () => { obs.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [enabled]);
}
