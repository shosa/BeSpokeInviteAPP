"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { RotateCcw } from "lucide-react";
import { useLang } from "@/lib/lang";
import { Switch } from "../ui/Switch";
import { askConfirm } from "./dialog";

// BeSpoke AI per i clienti: acceso/spento, modello, limiti, funzioni attive, prompt principale e consumi.
type Effort = "low" | "medium" | "high";
type Cap = "photos" | "places" | "theme" | "structure" | "rsvp" | "colors";
type Settings = { model: string; effort: Effort; callLimit: number; enabled: boolean; prompt: string | null; caps: Record<Cap, boolean>; maxRounds: number; history: number };
type Usage = { days: number; messages: number; counted: number; invitations: number; actions: number; input: number; output: number; cacheRead: number; cacheWrite: number };
type Data = {
  configured: boolean;
  settings: Settings;
  source: "console" | "ambiente" | "predefinito";
  models: { id: string; name: string }[];
  modelsError: string | null;
  efforts: Effort[];
  usage: Usage | null;
  defaultPrompt: string;
  capabilities: Cap[];
  bounds: { prompt: [number, number]; rounds: [number, number]; history: [number, number] };
};

const EFFORT_LABEL: Record<"it" | "en", Record<Effort, string>> = { it: { low: "Bassa", medium: "Media", high: "Alta" }, en: { low: "Low", medium: "Medium", high: "High" } };
const CAP_LABEL: Record<"it" | "en", Record<Cap, [string, string]>> = {
  it: {
    photos: ["Foto stock", "Cerca e inserisce foto"],
    places: ["Indirizzi", "Cerca luoghi reali"],
    theme: ["Cambio template", "Il cambio unico, come «Cambia template»"],
    structure: ["Struttura", "Aggiunge, toglie e sposta blocchi"],
    rsvp: ["Modulo di conferma", "Scrive le domande per gli ospiti"],
    colors: ["Colori dei blocchi", "Sfondo e testo del singolo blocco"],
  },
  en: {
    photos: ["Stock photos", "Searches and inserts photos"],
    places: ["Addresses", "Searches real places"],
    theme: ["Template change", "The one-time change, like «Change template»"],
    structure: ["Structure", "Adds, removes and moves blocks"],
    rsvp: ["RSVP form", "Writes the guest questions"],
    colors: ["Block colours", "Background and text of a single block"],
  },
};

export function AdminAssistant() {
  const lang = useLang();
  const t = (it: string, en: string) => (lang === "en" ? en : it);
  const [data, setData] = useState<Data | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [promptText, setPromptText] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    const res = await fetch("/api/admin/assistant");
    const body = (await res.json().catch(() => null)) as Data | { error?: string } | null;
    if (!res.ok || !body || !("settings" in body)) return toast.error((body as { error?: string } | null)?.error ?? t("Impossibile leggere le impostazioni", "Couldn't read the settings"));
    setData(body);
    setDraft(body.settings);
    setPromptText(body.settings.prompt ?? body.defaultPrompt);
  }
  useEffect(() => {
    void load();
  }, []);

  if (!data || !draft) return <p className="hint">{t("Caricamento…", "Loading…")}</p>;

  const fmt = (n: number) => n.toLocaleString(lang === "en" ? "en-GB" : "it-IT");
  const kTok = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toLocaleString(lang === "en" ? "en-GB" : "it-IT", { maximumFractionDigits: 1 })} M` : n >= 10_000 ? `${Math.round(n / 1000)} k` : fmt(n));
  const promptCustom = promptText.trim() !== data.defaultPrompt.trim();
  const nextPrompt = promptCustom ? promptText.trim() : null;
  const next: Settings = { ...draft, prompt: nextPrompt };
  const dirty = JSON.stringify(next) !== JSON.stringify(data.settings);
  const [pMin, pMax] = data.bounds.prompt;
  const promptBad = promptCustom && (promptText.trim().length < pMin || promptText.trim().length > pMax);
  const options = data.models.some((m) => m.id === draft.model) || !draft.model ? data.models : [{ id: draft.model, name: `${draft.model} (${t("non più elencato", "no longer listed")})` }, ...data.models];
  const capsOn = data.capabilities.filter((c) => draft.caps[c]).length;
  const u = data.usage;
  const cacheShare = u && u.input + u.cacheRead > 0 ? Math.round((u.cacheRead / (u.input + u.cacheRead + u.cacheWrite)) * 100) : null;

  async function save() {
    if (promptBad) return toast.error(t(`Il prompt deve avere da ${pMin} a ${pMax} caratteri`, `The prompt must be ${pMin}–${pMax} characters`));
    if (data!.settings.enabled && !next.enabled && !(await askConfirm({ title: t("Mettere in pausa BeSpoke AI?", "Pause BeSpoke AI?"), message: t("Il pannello sparisce dal builder di tutti i clienti.", "The panel disappears from every customer's builder."), confirmLabel: t("Metti in pausa", "Pause"), danger: true }))) return;
    setSaving(true);
    const res = await fetch("/api/admin/assistant", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    setSaving(false);
    if (!res.ok) return toast.error(body.error ?? t("Salvataggio non riuscito", "Saving failed"));
    toast.success(t("Salvato. Vale dalla prossima richiesta.", "Saved. Applies from the next request."));
    void load();
  }

  async function resetPrompt() {
    if (!(await askConfirm({ title: t("Tornare al prompt originale?", "Restore the original prompt?"), message: t("Le modifiche al testo vanno perse dopo il salvataggio.", "Your edits are lost once you save."), confirmLabel: t("Ripristina", "Restore") }))) return;
    setPromptText(data!.defaultPrompt);
  }

  const num = (v: string) => (v === "" ? 0 : Math.trunc(Number(v)));

  return (
    <div className="ai-set">
      <section className={`dt-card ai-status${draft.enabled ? " is-on" : " is-off"}`}>
        <div className="ai-status-main">
          <b>{draft.enabled ? t("Attivo per i clienti", "On for customers") : t("In pausa", "Paused")}</b>
          <small>
            {!data.configured
              ? t("Manca ANTHROPIC_KEY sul server.", "ANTHROPIC_KEY missing on the server.")
              : draft.enabled
                ? `${data.settings.model} · ${EFFORT_LABEL[lang][data.settings.effort].toLowerCase()} · ${data.settings.callLimit} ${t("richieste per invito", "requests per invitation")}`
                : t("Il pannello non compare nel builder.", "The panel is hidden in the builder.")}
          </small>
        </div>
        <Switch checked={draft.enabled} disabled={!data.configured} onChange={(v) => setDraft({ ...draft, enabled: v })} ariaLabel={t("BeSpoke AI attivo", "BeSpoke AI on")} />
      </section>

      {u && (
        <section className="kpis ai-kpis" aria-label={t("Consumi degli ultimi 30 giorni", "Usage in the last 30 days")}>
          <div className="adm-kpi"><span>{t("Messaggi · 30 gg", "Messages · 30 d")}</span><b>{fmt(u.messages)}</b><small>{fmt(u.counted)} {t("conteggiati", "counted")}</small></div>
          <div className="adm-kpi"><span>{t("Inviti", "Invitations")}</span><b>{fmt(u.invitations)}</b><small>{u.invitations ? `${(u.messages / u.invitations).toLocaleString(lang === "en" ? "en-GB" : "it-IT", { maximumFractionDigits: 1 })} ${t("messaggi a invito", "messages each")}` : "—"}</small></div>
          <div className="adm-kpi"><span>{t("Modifiche applicate", "Changes applied")}</span><b>{fmt(u.actions)}</b><small>{u.messages ? `${(u.actions / u.messages).toLocaleString(lang === "en" ? "en-GB" : "it-IT", { maximumFractionDigits: 1 })} ${t("a messaggio", "per message")}` : "—"}</small></div>
          <div className="adm-kpi"><span>Token</span><b>{kTok(u.input + u.output + u.cacheRead + u.cacheWrite)}</b><small>{kTok(u.output)} {t("in uscita", "output")}{cacheShare !== null ? ` · ${cacheShare}% cache` : ""}</small></div>
        </section>
      )}

      <section className="dt-card">
        <h3 className="dt-h">{t("Modello e limiti", "Model and limits")}</h3>
        {data.modelsError && <p className="ai-note">{data.modelsError}</p>}
        <div className="ac-form-grid ai-grid">
          <label className="ai-wide">
            <span>{t("Modello", "Model")}</span>
            <select value={draft.model} disabled={!data.configured || options.length === 0} onChange={(e) => setDraft({ ...draft, model: e.target.value })}>
              {options.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.id}</option>)}
            </select>
          </label>
          <label>
            <span>{t("Sforzo di ragionamento", "Reasoning effort")}</span>
            <select value={draft.effort} onChange={(e) => setDraft({ ...draft, effort: e.target.value as Effort })}>
              {data.efforts.map((e) => <option key={e} value={e}>{EFFORT_LABEL[lang][e]}</option>)}
            </select>
          </label>
          <label>
            <span>{t("Richieste per invito", "Requests per invitation")}</span>
            <input type="number" min={1} max={500} step={1} value={draft.callLimit} onChange={(e) => setDraft({ ...draft, callLimit: num(e.target.value) })} />
          </label>
          <label>
            <span>{t("Passi per messaggio", "Steps per message")}</span>
            <input type="number" min={data.bounds.rounds[0]} max={data.bounds.rounds[1]} step={1} value={draft.maxRounds} onChange={(e) => setDraft({ ...draft, maxRounds: num(e.target.value) })} />
          </label>
          <label>
            <span>{t("Memoria (messaggi)", "Memory (messages)")}</span>
            <input type="number" min={data.bounds.history[0]} max={data.bounds.history[1]} step={1} value={draft.history} onChange={(e) => setDraft({ ...draft, history: num(e.target.value) })} />
          </label>
        </div>
      </section>

      <section className="dt-card">
        <h3 className="dt-h">{t("Cosa può fare", "What it can do")}<i>{capsOn}/{data.capabilities.length}</i></h3>
        <ul className="ai-caps">
          {data.capabilities.map((c) => (
            <li key={c}>
              <span><b>{CAP_LABEL[lang][c][0]}</b><small>{CAP_LABEL[lang][c][1]}</small></span>
              <Switch checked={draft.caps[c]} onChange={(v) => setDraft({ ...draft, caps: { ...draft.caps, [c]: v } })} ariaLabel={CAP_LABEL[lang][c][0]} />
            </li>
          ))}
        </ul>
      </section>

      <section className="dt-card">
        <div className="ai-prompt-head">
          <h3 className="dt-h">{t("Prompt principale", "Main prompt")}<i className={promptCustom ? "is-custom" : ""}>{promptCustom ? t("personalizzato", "custom") : t("originale", "original")}</i></h3>
          {promptCustom && <button type="button" className="dt-btn ai-reset" onClick={() => void resetPrompt()}><RotateCcw size={13} aria-hidden="true" />{t("Originale", "Original")}</button>}
        </div>
        <div className="ai-prompt">
          <textarea value={promptText} spellCheck={false} aria-label={t("Prompt principale", "Main prompt")} aria-invalid={promptBad} onChange={(e) => setPromptText(e.target.value)} />
          <p className={`ai-note${promptBad ? " is-bad" : ""}`}>
            {fmt(promptText.trim().length)} / {fmt(pMax)} · {t("blocchi, campi e tipi di evento si aggiungono da soli", "blocks, fields and event types are appended automatically")}
          </p>
        </div>
      </section>

      <div className="ai-save">
        {dirty && <span>{t("Modifiche non salvate", "Unsaved changes")}</span>}
        <button type="button" className="dt-btn" disabled={!dirty || saving} onClick={() => { setDraft(data.settings); setPromptText(data.settings.prompt ?? data.defaultPrompt); }}>{t("Annulla", "Discard")}</button>
        <button type="button" className="dt-btn is-primary" disabled={!dirty || saving || !data.configured || promptBad} onClick={() => void save()}>
          {saving ? t("Salvataggio…", "Saving…") : t("Salva", "Save")}
        </button>
      </div>
    </div>
  );
}
