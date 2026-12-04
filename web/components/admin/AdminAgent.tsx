"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Database, Send, Sparkles, Wrench, X } from "lucide-react";
import { useLang } from "@/lib/lang";

// Agente della console: pulsante flottante che apre una chat. Legge i dati da solo; ogni modifica arriva come
// proposta con «Conferma» e «Annulla» e parte solo al clic. La conversazione resta finché la pagina è aperta.
type Block = { type: string; text?: string; name?: string; input?: Record<string, unknown>; id?: string };
type Msg = { role: "user" | "assistant"; content: string | Block[] };
type Pending = { id: string; method: string; path: string; body: unknown; summary: string };

const toolLabel = (b: Block, en: boolean) => {
  if (b.name === "sql_query") return en ? "Reading the database" : "Consulto il database";
  if (b.name === "console_get") return `${en ? "Opening" : "Apro"} ${String(b.input?.path ?? "").replace("/api/admin/", "")}`;
  if (b.name === "console_action") return en ? "Preparing an operation" : "Preparo un'operazione";
  return b.name ?? "";
};

// Testo dell'assistente: grassetti (**…**) e a capo; il resto così com'è.
function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return <>{parts.map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>))}</>;
}

export function AdminAgent() {
  const en = useLang() === "en";
  const t = (it: string, e: string) => (en ? e : it);
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ pending: Pending; partial: unknown[] } | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages, pending, busy]);

  async function call(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => ({}))) as { messages?: Msg[]; pending?: Pending; partial?: unknown[]; error?: string };
      if (data.messages) setMessages(data.messages);
      setPending(data.pending ? { pending: data.pending, partial: data.partial ?? [] } : null);
      if (!res.ok) setError(data.error ?? t("Qualcosa non ha funzionato, riprova.", "Something went wrong, please try again."));
    } catch {
      setError(t("Connessione assente, riprova.", "No connection, please try again."));
    } finally {
      setBusy(false);
    }
  }

  function send(e?: React.FormEvent) {
    e?.preventDefault();
    const text = input.trim();
    if (!text || busy || pending) return;
    const next: Msg[] = [...messages, { role: "user", content: text }];
    setMessages(next);
    setInput("");
    void call({ messages: next });
  }

  function decide(approve: boolean) {
    if (!pending) return;
    const p = pending;
    setPending(null);
    void call({ messages, decision: { approve, pending: p.pending, partial: p.partial } });
  }

  // Ciò che si vede: i testi di admin e assistente, e una riga per ogni consultazione. I risultati restano nascosti.
  const rows: { key: string; who: "me" | "ai" | "tool"; text: string }[] = [];
  messages.forEach((m, i) => {
    if (typeof m.content === "string") { if (m.role === "user") rows.push({ key: `${i}`, who: "me", text: m.content }); return; }
    // I testi che l'assistente scrive insieme a una consultazione sono suoi appunti di lavoro («lo codifico»,
    // «nessun prodotto creato…»): non si mostrano, conta la risposta finale.
    const working = m.role === "assistant" && m.content.some((b) => b.type === "tool_use");
    m.content.forEach((b, j) => {
      if (b.type === "text" && b.text?.trim() && !working) rows.push({ key: `${i}-${j}`, who: m.role === "user" ? "me" : "ai", text: b.text });
      if (b.type === "tool_use") rows.push({ key: `${i}-${j}`, who: "tool", text: toolLabel(b, en) });
    });
  });

  return (
    <>
      {!open && (
        <button type="button" className="aga-fab" onClick={() => setOpen(true)} aria-label={t("Apri l'assistente della console", "Open the console assistant")}>
          <Sparkles size={20} aria-hidden="true" /><span>BeSpoke AI</span>
        </button>
      )}
      {open && (
        <section className="aga" role="dialog" aria-label={t("Assistente della console", "Console assistant")}>
          <header className="aga-head">
            <span className="aga-title"><Sparkles size={18} aria-hidden="true" /> {t("Assistente della console", "Console assistant")}</span>
            <div>
              {messages.length > 0 && <button type="button" className="aga-link" disabled={busy} onClick={() => { setMessages([]); setPending(null); setError(null); }}>{t("Nuova chat", "New chat")}</button>}
              <button type="button" className="aga-x" aria-label={t("Chiudi", "Close")} onClick={() => setOpen(false)}><X size={18} aria-hidden="true" /></button>
            </div>
          </header>
          <div className="aga-body">
            {rows.length === 0 && (
              <div className="aga-empty">
                <p>{t("Chiedimi dei clienti, degli ordini, degli inviti o del sito, oppure chiedimi di fare un'operazione: le modifiche partono solo quando le confermi.", "Ask me about customers, orders, invitations or the site, or ask me to do something: changes only run when you confirm them.")}</p>
                {[
                  t("Quanti inviti sono online e quante risposte hanno ricevuto?", "How many invitations are live and how many replies have they had?"),
                  t("Chi ha acquisti ancora da attivare?", "Who has purchases still to activate?"),
                  t("Quali template sono i più usati?", "Which templates are used the most?"),
                ].map((q) => <button key={q} type="button" className="aga-chip" onClick={() => setInput(q)}>{q}</button>)}
              </div>
            )}
            {rows.map((r) => (
              <div key={r.key} className={`aga-row is-${r.who}`}>
                {r.who === "tool" ? <span className="aga-tool"><Database size={13} aria-hidden="true" /> {r.text}</span> : <div className="aga-bubble"><Rich text={r.text} /></div>}
              </div>
            ))}
            {pending && (
              <div className="aga-confirm" role="group" aria-label={t("Operazione da confermare", "Operation to confirm")}>
                <p className="aga-confirm-title"><Wrench size={15} aria-hidden="true" /> {pending.pending.summary || t("Operazione da confermare", "Operation to confirm")}</p>
                <code>{pending.pending.method} {pending.pending.path}{pending.pending.body && JSON.stringify(pending.pending.body) !== "{}" ? `\n${JSON.stringify(pending.pending.body, null, 1)}` : ""}</code>
                <div className="aga-confirm-actions">
                  <button type="button" className="btn ghost small" onClick={() => decide(false)} disabled={busy}>{t("Annulla", "Cancel")}</button>
                  <button type="button" className="btn solid small" onClick={() => decide(true)} disabled={busy}><Check size={15} aria-hidden="true" /> {t("Conferma", "Confirm")}</button>
                </div>
              </div>
            )}
            {busy && <div className="aga-row is-tool"><span className="aga-tool aga-thinking">{t("Sto lavorando…", "Working…")}</span></div>}
            {error && <p className="form-error" role="alert">{error}</p>}
            <div ref={end} />
          </div>
          <form className="aga-input" onSubmit={send}>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
              placeholder={pending ? t("Conferma o annulla l'operazione sopra", "Confirm or cancel the operation above") : t("Scrivi una domanda o un'operazione…", "Write a question or an operation…")}
              rows={2}
              disabled={busy || !!pending}
              aria-label={t("Messaggio", "Message")}
            />
            <button type="submit" className="aga-send" disabled={busy || !!pending || !input.trim()} aria-label={t("Invia", "Send")}><Send size={18} aria-hidden="true" /></button>
          </form>
        </section>
      )}
    </>
  );
}
