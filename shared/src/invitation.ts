import { EVENT_TYPES, activeFeatures, enabledModels, enabledThemes, getModel, getTheme, type Catalog, type EventType } from "./catalog";
import type { AddonKey } from "./addons";
import { sanitizeValues } from "./engine/values";
import { sanitizeQuestions, type RsvpQuestion, type ThemeManifest } from "./engine/manifest";
import { BLOCK_TYPES, EVENT_DEFAULTS, EVENT_FIELDS, HERO_EVENT_KEYS, blockAllowed, blockDef, blockFields, defaultBlocks, makeBlock, newBlockId, templateBlocks, type BlockInstance, type BlockType } from "./blocks";
import { sanitizeFontMap } from "./fonts";
import { cleanExtraLocales, isLocale, type Locale } from "./locales";

export type { RsvpQuestion } from "./engine/manifest";
export type { BlockInstance, BlockType } from "./blocks";

// Configurazione di un invito: dati dell'evento, lista ordinata di blocchi, domande di conferma.
// `themeId` è lo stile (colori, font, CSS). Il contenuto è tutto nei blocchi.
export type InviteConfig = {
  themeId: string;
  model: string;
  addons: AddonKey[]; // solo funzioni acquistabili per il modello
  eventType: EventType;
  locale: Locale; // lingua principale: quella in cui si scrive, mostrata nel builder
  extraLocales?: Locale[]; // lingue in più, tradotte da BeSpoke AI alla pubblicazione
  event: Record<string, unknown>; // titolo, nomi, data, ora, luogo, indirizzo
  blocks: BlockInstance[];
  rsvpQuestions: RsvpQuestion[];
};

// Regole dell'invito acquistato: le modifiche sono illimitate (ogni pubblicazione aggiorna l'invito degli ospiti);
// dopo l'acquisto il template non cambia più e, dopo la prima pubblicazione, nemmeno il link.
// Usata sia dalla modifica dell'invito sia dall'assistente del builder: non duplicare la logica altrove.
export function editRules(inv: { status: string; edit_count: number }): { readOnly: boolean; themeLocked: boolean } {
  return { readOnly: false, themeLocked: inv.status === "paid" };
}

// Cambio di template: contenuto e blocchi restano; tornano al template solo i colori personalizzati dei blocchi.
// Usata dal builder (anteprima e conferma), dal server e dall'assistente: stessa trasformazione ovunque.
export function withTheme(config: InviteConfig, themeId: string): InviteConfig {
  const blocks = config.blocks.map((b) => {
    const props = { ...b.props };
    delete props.lookBg;
    delete props.lookInk;
    delete props.lookCover;
    return { ...b, props };
  });
  return { ...config, themeId, blocks };
}

// Lo slug del link: minuscole, numeri e trattini, da 3 a 60 caratteri, senza trattini agli estremi.
export function normalizeSlug(input: unknown): string | null {
  const s = String(input ?? "").trim().toLowerCase().replace(/\s+/g, "-");
  if (!/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(s) || s.includes("--")) return null;
  return s;
}

export const MAX_BLOCKS = 30;

// Domande di partenza per la conferma di presenza.
export const DEFAULT_RSVP: RsvpQuestion[] = [
  { id: "name", label: "Nome e cognome", type: "text", required: true },
  { id: "attending", label: "Parteciperai?", type: "yes-no", required: true, yes: "Sì, con piacere", no: "Purtroppo non posso" },
  { id: "guests", label: "Numero di persone (compreso te)", type: "number" },
  { id: "note", label: "Un messaggio per gli sposi", type: "text" },
];

// Stesse domande in inglese, per gli inviti con lingua della pagina inglese.
export const DEFAULT_RSVP_EN: RsvpQuestion[] = [
  { id: "name", label: "Full name", type: "text", required: true },
  { id: "attending", label: "Will you attend?", type: "yes-no", required: true, yes: "Yes, with pleasure", no: "Sorry, I cannot" },
  { id: "guests", label: "Number of people (including you)", type: "number" },
  { id: "note", label: "A message for the hosts", type: "text" },
];

// Domanda che dice se l'ospite viene: quella con id "attending" (domande di partenza), altrimenti la prima sì/no.
// Gli inviti con domande personalizzate hanno id come "q2": cercare solo "attending" li leggeva tutti come assenti.
export function attendanceQuestion(questions: RsvpQuestion[]): RsvpQuestion | undefined {
  return questions.find((q) => q.id === "attending" && q.type === "yes-no") ?? questions.find((q) => q.type === "yes-no");
}

// Domanda sul numero di persone: id "guests", altrimenti la prima domanda numerica.
export function partySizeQuestion(questions: RsvpQuestion[]): RsvpQuestion | undefined {
  return questions.find((q) => q.id === "guests" && q.type === "number") ?? questions.find((q) => q.type === "number");
}

// Presenza dichiarata in una risposta: true, false, o null se l'invito non chiede la presenza.
export function attendanceOf(questions: RsvpQuestion[], answers: Record<string, unknown>): boolean | null {
  const q = attendanceQuestion(questions);
  if (!q) return null;
  const v = answers[q.id];
  return v === true ? true : v === false ? false : null;
}

// Persone in una risposta positiva: il numero dichiarato (almeno 1), altrimenti 1.
export function partySizeOf(questions: RsvpQuestion[], answers: Record<string, unknown>): number {
  const q = partySizeQuestion(questions);
  const n = q ? Number(answers[q.id]) : NaN;
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : 1;
}

// Stesse domande in spagnolo e francese, per gli inviti con queste lingue principali.
export const DEFAULT_RSVP_ES: RsvpQuestion[] = [
  { id: "name", label: "Nombre y apellidos", type: "text", required: true },
  { id: "attending", label: "¿Vendrás?", type: "yes-no", required: true, yes: "Sí, con mucho gusto", no: "Lo siento, no puedo" },
  { id: "guests", label: "Número de personas (incluido tú)", type: "number" },
  { id: "note", label: "Un mensaje para los anfitriones", type: "text" },
];
export const DEFAULT_RSVP_FR: RsvpQuestion[] = [
  { id: "name", label: "Nom et prénom", type: "text", required: true },
  { id: "attending", label: "Serez-vous présent ?", type: "yes-no", required: true, yes: "Oui, avec plaisir", no: "Désolé, je ne peux pas" },
  { id: "guests", label: "Nombre de personnes (vous compris)", type: "number" },
  { id: "note", label: "Un message pour les hôtes", type: "text" },
];

export function defaultRsvp(locale: Locale): RsvpQuestion[] {
  return locale === "en" ? DEFAULT_RSVP_EN : locale === "es" ? DEFAULT_RSVP_ES : locale === "fr" ? DEFAULT_RSVP_FR : DEFAULT_RSVP;
}

// Config di partenza per un nuovo invito, con i blocchi che le funzioni del modello abilitano.
export function defaultConfig(theme: ThemeManifest, model: string, eventType: EventType = "wedding", features: ReadonlySet<AddonKey> = new Set()): InviteConfig {
  const type = EVENT_TYPES.find((e) => e.id === eventType) ?? EVENT_TYPES[0];
  const event: Record<string, unknown> = { ...EVENT_DEFAULTS, title: type.sampleTitle };
  event.eventDate = new Date(Date.now() + 1000 * 60 * 60 * 24 * 60).toISOString().slice(0, 10);
  return {
    themeId: theme.id,
    model,
    addons: [],
    eventType,
    locale: "it",
    event,
    blocks: templateBlocks(theme.demo, features),
    rsvpQuestions: DEFAULT_RSVP,
  };
}

export function makeSlug(title: string): string {
  const base = title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `${base || "invito"}-${Math.random().toString(36).slice(2, 7)}`;
}

// Valida e normalizza la configurazione ricevuta dal client: nessun campo è fidato.
// Ritorna null se lo stile o il modello non sono disponibili.
export function sanitizeConfig(c: Catalog, input: unknown): InviteConfig | null {
  if (!input || typeof input !== "object") return null;
  const x = input as Record<string, unknown>;
  const locale: Locale = isLocale(x.locale) ? x.locale : "it";
  const extraLocales = cleanExtraLocales(locale, x.extraLocales);
  const models = enabledModels(c);
  if (models.length === 0) return null;
  const model = getModel(c, String(x.model)) ? String(x.model) : models[0].id;
  // Save the date: si riconosce dal suo blocco. Se il template non c'è più, si ripiega su uno dello stesso tipo.
  const kind = Array.isArray(x.blocks) && x.blocks.some((b) => b && typeof b === "object" && (b as { type?: unknown }).type === "savethedate") ? "savethedate" : "invitation";
  const theme = getTheme(c, String(x.themeId), model) ?? enabledThemes(c, model, kind)[0];
  if (!theme) return null;

  const options = getModel(c, model)?.options ?? [];
  const selected = Array.isArray(x.addons)
    ? [...new Set(x.addons.filter((a): a is AddonKey => typeof a === "string" && options.includes(a as AddonKey)))]
    : [];
  const features = activeFeatures(c, model, selected);
  const eventType = EVENT_TYPES.some((e) => e.id === x.eventType) ? (x.eventType as EventType) : "wedding";

  const blocks = sanitizeBlocks(x.blocks, features, theme);
  const hasForm = blocks.some((b) => b.type === "rsvp") && features.has("rsvp");
  const questions = hasForm ? sanitizeQuestions(x.rsvpQuestions, "rsvpQuestions") : [];

  return {
    themeId: theme.id,
    model,
    addons: selected,
    eventType,
    locale,
    ...(extraLocales.length ? { extraLocales } : {}),
    event: sanitizeValues(EVENT_FIELDS, x.event, features),
    blocks,
    rsvpQuestions: questions.length ? questions : hasForm ? defaultRsvp(locale) : [],
  };
}

// Blocchi: solo tipi noti, funzioni acquistate, blocchi unici, proprietà ripulite, al massimo MAX_BLOCKS.
export function sanitizeBlocks(input: unknown, features: ReadonlySet<AddonKey>, theme?: ThemeManifest | null): BlockInstance[] {
  const kind = theme?.kind ?? "invitation";
  if (!Array.isArray(input)) return [];
  const out: BlockInstance[] = [];
  const seen = new Set<string>();
  for (const raw of input.slice(0, MAX_BLOCKS)) {
    if (!raw || typeof raw !== "object") continue;
    const y = raw as Record<string, unknown>;
    const type = (BLOCK_TYPES as readonly string[]).includes(String(y.type)) ? (y.type as BlockType) : null;
    const def = type ? blockDef(type) : undefined;
    if (!def || !type) continue;
    if (theme && !blockAllowed(type, kind)) continue;
    if (def.feature && !features.has(def.feature)) continue;
    const fields = blockFields(type, theme);
    if (def.unique && seen.has(type)) continue;
    seen.add(type);
    const id = typeof y.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(y.id) ? y.id : newBlockId();
    // Font scelti per i singoli testi del blocco: solo i campi di testo (e i titoli dell'evento nell'intestazione).
    const textKeys = [...fields.filter((f) => f.type === "text" || f.type === "longtext").map((f) => f.key), ...(type === "hero" || type === "savethedate" ? HERO_EVENT_KEYS : [])];
    const fonts = sanitizeFontMap(textKeys, (y.props as Record<string, unknown> | null | undefined)?.fonts);
    out.push({
      id,
      type,
      hidden: y.hidden === true,
      props: { ...sanitizeValues(fields, y.props, features), ...(fonts ? { fonts } : {}) },
    });
  }
  return out;
}

// Il blocco nuovo di un tipo, con le proprietà di partenza (per l'aggiunta dal builder).
export { makeBlock };

// L'invito ha il modulo di conferma: il tema lo supporta, il modello (o un addon) lo prevede, e c'è il blocco.
export function hasRsvp(c: Catalog, config: Pick<InviteConfig, "themeId" | "model" | "addons" | "blocks">): boolean {
  const theme = getTheme(c, config.themeId, config.model);
  return !!theme && activeFeatures(c, config.model, config.addons).has("rsvp") && config.blocks.some((b) => b.type === "rsvp" && !b.hidden);
}
