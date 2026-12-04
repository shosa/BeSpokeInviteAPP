"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { useLang } from "@/lib/lang";

// Finestre della console al posto di confirm() e prompt() del browser: stesso stile della console, Esc annulla,
// Invio conferma. Si usano come le funzioni del browser, ma con await:
//   if (!(await askConfirm({ title: "Eliminare il brano?", danger: true }))) return;
//   const v = await askText({ title: "Nuova email", initial: email, type: "email" }); // null se annullato
// <DialogHost /> va montato una volta (nella console).

type Base = { title: string; message?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean };
type ConfirmReq = Base & { kind: "confirm"; resolve: (v: boolean) => void };
type TextReq = Base & { kind: "text"; initial?: string; placeholder?: string; type?: "text" | "email" | "number"; inputMode?: "numeric" | "text" | "email"; validate?: (v: string) => string | null; resolve: (v: string | null) => void };
type Req = ConfirmReq | TextReq;

let push: ((r: Req) => void) | null = null;
const queue: Req[] = [];

function open(r: Req) {
  if (push) push(r);
  else queue.push(r);
}

export function askConfirm(o: Base): Promise<boolean> {
  return new Promise((resolve) => open({ ...o, kind: "confirm", resolve }));
}

export function askText(o: Base & Omit<TextReq, "kind" | "resolve" | keyof Base>): Promise<string | null> {
  return new Promise((resolve) => open({ ...o, kind: "text", resolve }));
}

export function DialogHost() {
  const en = useLang() === "en";
  const [list, setList] = useState<Req[]>([]);
  useEffect(() => {
    push = (r) => setList((l) => [...l, r]);
    if (queue.length) setList((l) => [...l, ...queue.splice(0)]);
    return () => { push = null; };
  }, []);
  const cur = list[0];
  if (!cur) return null;
  const done = () => setList((l) => l.slice(1));
  return <Dialog key={list.length + cur.title} req={cur} en={en} onDone={done} />;
}

function Dialog({ req, en, onDone }: { req: Req; en: boolean; onDone: () => void }) {
  const [value, setValue] = useState(req.kind === "text" ? req.initial ?? "" : "");
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const ok = useRef<HTMLButtonElement>(null);
  const before = useRef<Element | null>(null);

  useEffect(() => {
    before.current = document.activeElement;
    (req.kind === "text" ? input.current : ok.current)?.focus();
    input.current?.select();
    return () => { (before.current as HTMLElement | null)?.focus?.(); };
  }, [req]);

  const cancel = () => {
    if (req.kind === "confirm") req.resolve(false);
    else req.resolve(null);
    onDone();
  };
  const confirm = () => {
    if (req.kind === "text") {
      const err = req.validate?.(value) ?? null;
      if (err) { setError(err); input.current?.focus(); return; }
      req.resolve(value);
    } else req.resolve(true);
    onDone();
  };

  return (
    <div className="cd-back" onMouseDown={(e) => { if (e.target === e.currentTarget) cancel(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } }}>
      <form className={`cd${req.danger ? " is-danger" : ""}`} role={req.danger ? "alertdialog" : "dialog"} aria-modal="true" aria-labelledby="cd-title" aria-describedby={req.message ? "cd-msg" : undefined} onSubmit={(e) => { e.preventDefault(); confirm(); }}>
        <div className="cd-head">
          {req.danger && <span className="cd-ico" aria-hidden="true"><AlertTriangle size={18} /></span>}
          <h2 id="cd-title">{req.title}</h2>
          <button type="button" className="cd-x" aria-label={en ? "Close" : "Chiudi"} onClick={cancel}><X size={16} aria-hidden="true" /></button>
        </div>
        {req.message && <p id="cd-msg" className="cd-msg">{req.message}</p>}
        {req.kind === "text" && (
          <>
            <input ref={input} className="cd-in" type={req.type ?? "text"} inputMode={req.inputMode} value={value} placeholder={req.placeholder} aria-label={req.title} aria-invalid={Boolean(error)} onChange={(e) => { setValue(e.target.value); setError(null); }} />
            {error && <p className="cd-err" role="alert">{error}</p>}
          </>
        )}
        <div className="cd-acts">
          <button type="button" className="dt-btn" onClick={cancel}>{req.cancelLabel ?? (en ? "Cancel" : "Annulla")}</button>
          <button ref={ok} type="submit" className={`dt-btn ${req.danger ? "is-danger" : "is-primary"}`}>{req.confirmLabel ?? (en ? "Confirm" : "Conferma")}</button>
        </div>
      </form>
    </div>
  );
}
