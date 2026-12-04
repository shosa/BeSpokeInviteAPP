import Anthropic from "@anthropic-ai/sdk";
import { pool } from "./db";

// Parametri di gestione dell'assistente, modificabili dalla console admin (tabella settings, chiave 'assistant').
// L'elenco dei modelli non è nel codice: lo legge l'API ufficiale di Anthropic con la chiave del server.

export const EFFORTS = ["low", "medium", "high"] as const;
export type Effort = (typeof EFFORTS)[number];
// Funzioni dell'assistente che la console può spegnere una per una.
export const CAPABILITIES = ["photos", "places", "theme", "structure", "rsvp", "colors"] as const;
export type Capability = (typeof CAPABILITIES)[number];
export type AssistantSettings = {
  model: string;
  effort: Effort;
  callLimit: number;
  enabled: boolean; // spento: il pannello sparisce dal builder dei clienti
  prompt: string | null; // prompt principale personalizzato; null = quello originale
  caps: Record<Capability, boolean>;
  maxRounds: number; // passi di strumenti per messaggio
  history: number; // messaggi di cronologia inviati al modello
};
export type ModelOption = { id: string; name: string };
export type AssistantSource = "console" | "ambiente" | "predefinito";

export const PROMPT_MIN = 200;
export const PROMPT_MAX = 20_000;
export const ROUNDS = { min: 2, max: 16 } as const;
export const HISTORY = { min: 2, max: 40 } as const;

// Valori di ripiego se né la console né l'ambiente li impostano.
export const FALLBACK: AssistantSettings = {
  model: "claude-opus-5-5",
  effort: "medium",
  callLimit: 40,
  enabled: true,
  prompt: null,
  caps: { photos: true, places: true, theme: true, structure: true, rsvp: true, colors: true },
  maxRounds: 8,
  history: 12,
};
const MODELS_TTL_MS = 10 * 60 * 1000;

let modelsCache: { at: number; models: ModelOption[] } | null = null;

const intIn = (v: unknown, min: number, max: number): number | null => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : null);

export function cleanCaps(v: unknown): Record<Capability, boolean> {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  return Object.fromEntries(CAPABILITIES.map((c) => [c, o[c] !== false])) as Record<Capability, boolean>;
}

export function cleanPrompt(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\r\n/g, "\n").trim();
  return s.length >= PROMPT_MIN && s.length <= PROMPT_MAX ? s : null;
}

// Impostazioni salvate dalla console, con il ripiego sull'ambiente (ASSISTANT_MODEL) e poi sul valore di base.
export async function loadAssistantSettings(): Promise<{ settings: AssistantSettings; source: AssistantSource }> {
  const { rows } = await pool.query("SELECT value FROM settings WHERE key = 'assistant'");
  const saved = (rows[0]?.value ?? {}) as Partial<Record<keyof AssistantSettings, unknown>>;
  const savedModel = typeof saved.model === "string" && saved.model.length > 0 && saved.model.length <= 100 ? saved.model : null;
  const envModel = process.env.ASSISTANT_MODEL?.trim() || null;
  const effort = EFFORTS.find((e) => e === saved.effort) ?? FALLBACK.effort;
  const callLimit = intIn(saved.callLimit, 1, 500) ?? FALLBACK.callLimit;
  const model = savedModel ?? envModel ?? FALLBACK.model;
  const source: AssistantSource = savedModel ? "console" : envModel ? "ambiente" : "predefinito";
  return {
    settings: {
      model,
      effort,
      callLimit,
      enabled: saved.enabled !== false,
      prompt: cleanPrompt(saved.prompt),
      caps: cleanCaps(saved.caps),
      maxRounds: intIn(saved.maxRounds, ROUNDS.min, ROUNDS.max) ?? FALLBACK.maxRounds,
      history: intIn(saved.history, HISTORY.min, HISTORY.max) ?? FALLBACK.history,
    },
    source,
  };
}

export async function saveAssistantSettings(s: AssistantSettings): Promise<void> {
  await pool.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ('assistant', $1, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify(s)],
  );
}

// Consumi degli ultimi giorni, dalla tabella assistant_usage.
export async function assistantUsage(days: number) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS messages, count(*) FILTER (WHERE counted)::int AS counted, count(DISTINCT invitation_id)::int AS invitations,
            coalesce(sum(input_tokens), 0)::bigint AS input, coalesce(sum(output_tokens), 0)::bigint AS output,
            coalesce(sum(cache_read_tokens), 0)::bigint AS cache_read, coalesce(sum(cache_write_tokens), 0)::bigint AS cache_write,
            coalesce(sum(actions), 0)::int AS actions
       FROM assistant_usage WHERE created_at > now() - make_interval(days => $1)`,
    [days],
  );
  const r = rows[0];
  return {
    days,
    messages: r.messages as number,
    counted: r.counted as number,
    invitations: r.invitations as number,
    actions: r.actions as number,
    input: Number(r.input),
    output: Number(r.output),
    cacheRead: Number(r.cache_read),
    cacheWrite: Number(r.cache_write),
  };
}

// Modelli attivi per la chiave del server, dall'API ufficiale. Il risultato resta in memoria per pochi minuti.
export async function listAssistantModels(apiKey: string): Promise<ModelOption[]> {
  if (modelsCache && Date.now() - modelsCache.at < MODELS_TTL_MS) return modelsCache.models;
  const client = new Anthropic({ apiKey });
  const models: ModelOption[] = [];
  for await (const m of client.models.list({ limit: 100, lifecycle: ["active"] })) models.push({ id: m.id, name: m.display_name });
  modelsCache = { at: Date.now(), models };
  return models;
}
