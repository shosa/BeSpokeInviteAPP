import { BLOCK_TYPES, makeBlock, type BlockInstance, type BlockType } from "./blocks";
import { sanitizeQuestions, type RsvpQuestion } from "./engine/manifest";
import type { InviteConfig } from "./invitation";
import type { Locale } from "./locales";

// Wizard iniziale del builder (e del planner): i dati di base dell'invito, chiesti a passi.
// Dalle risposte si impostano i campi dell'evento e si aggiungono o tolgono i blocchi collegati:
// luogo → Location, indirizzo → Mappa, ringraziamento → Firma, conferma di presenza → Conferma con le sue domande.

export type SetupInput = {
  title: string;
  eventDate: string;
  venue: string;
  address: string;
  signature: string;
  rsvp: boolean;
  questions: RsvpQuestion[];
};

// Domande pronte da attivare nel wizard. Nome e presenza sono sempre incluse.
export type PresetQuestion = RsvpQuestion & { locked?: boolean; on?: boolean };
export function presetQuestions(locale: Locale): PresetQuestion[] {
  const T: Record<Locale, string[]> = {
    // nome, presenza, sì, no, persone, allergie, alloggio, navetta, sì breve, messaggio
    it: ["Nome e cognome", "Parteciperai?", "Sì, con piacere", "Purtroppo non posso", "Numero di persone (compreso te)", "Allergie o intolleranze", "Ti serve un alloggio?", "Ti serve la navetta?", "Sì", "Un messaggio per gli sposi"],
    en: ["Full name", "Will you attend?", "Yes, with pleasure", "Sorry, I cannot", "Number of people (including you)", "Allergies or intolerances", "Do you need accommodation?", "Do you need the shuttle?", "Yes", "A message for the hosts"],
    es: ["Nombre y apellidos", "¿Vendrás?", "Sí, con mucho gusto", "Lo siento, no puedo", "Número de personas (incluido tú)", "Alergias o intolerancias", "¿Necesitas alojamiento?", "¿Necesitas el autobús?", "Sí", "Un mensaje para los anfitriones"],
    fr: ["Nom et prénom", "Serez-vous présent ?", "Oui, avec plaisir", "Désolé, je ne peux pas", "Nombre de personnes (vous compris)", "Allergies ou intolérances", "Avez-vous besoin d'un hébergement ?", "Avez-vous besoin de la navette ?", "Oui", "Un message pour les hôtes"],
  };
  const t = T[locale] ?? T.it;
  return [
    { id: "name", label: t[0], type: "text", required: true, locked: true, on: true },
    { id: "attending", label: t[1], type: "yes-no", required: true, yes: t[2], no: t[3], locked: true, on: true },
    { id: "guests", label: t[4], type: "number", on: true },
    { id: "allergies", label: t[5], type: "text" },
    { id: "lodging", label: t[6], type: "yes-no", yes: t[8], no: locale === "fr" ? "Non" : "No" },
    { id: "shuttle", label: t[7], type: "yes-no", yes: t[8], no: locale === "fr" ? "Non" : "No" },
    { id: "note", label: t[9], type: "text", on: true },
  ];
}

const ORDER = BLOCK_TYPES as readonly string[];

// Inserisce un blocco al suo posto naturale (l'ordine del registro dei blocchi), se manca. Ritorna il blocco.
function ensure(blocks: BlockInstance[], type: BlockType, locale: Locale): BlockInstance {
  const found = blocks.find((b) => b.type === type);
  if (found) {
    found.hidden = false;
    return found;
  }
  const block = makeBlock(type, locale === "it" ? "it" : "en");
  const at = blocks.findIndex((b) => ORDER.indexOf(b.type) > ORDER.indexOf(type));
  if (at < 0) blocks.push(block);
  else blocks.splice(at, 0, block);
  return block;
}

const without = (blocks: BlockInstance[], type: BlockType) => blocks.filter((b) => b.type !== type);

// Applica le risposte del wizard alla configurazione. Non valida: il server passa il risultato da sanitizeConfig.
export function applySetup(config: InviteConfig, input: SetupInput): InviteConfig {
  const locale: Locale = config.locale ?? "it";
  let blocks: BlockInstance[] = JSON.parse(JSON.stringify(config.blocks ?? []));
  const event = { ...(config.event ?? {}), title: input.title, eventDate: input.eventDate, venue: input.venue, address: input.address };

  // Save the date: un solo blocco; il luogo va nella sua riga «luogo», niente altri blocchi.
  const std = blocks.find((b) => b.type === "savethedate");
  if (std) {
    std.props = { ...std.props, place: input.venue || "" };
    return { ...config, event, blocks, rsvpQuestions: [] };
  }
  if (input.venue) ensure(blocks, "venue", locale).props.venue = input.venue;
  else blocks = without(blocks, "venue");

  if (input.address) ensure(blocks, "map", locale);
  else blocks = without(blocks, "map");

  if (input.signature) ensure(blocks, "footer", locale).props.signature = input.signature;
  else blocks = without(blocks, "footer");

  let rsvpQuestions: RsvpQuestion[] = [];
  if (input.rsvp) {
    ensure(blocks, "rsvp", locale);
    rsvpQuestions = sanitizeQuestions(input.questions, "rsvpQuestions");
    // La domanda sulla presenza c'è sempre: senza, le risposte non dicono chi viene.
    if (!rsvpQuestions.some((q) => q.type === "yes-no" && q.id === "attending")) {
      const attending = presetQuestions(locale).find((q) => q.id === "attending")!;
      rsvpQuestions = [{ id: attending.id, label: attending.label, type: attending.type, required: true, yes: attending.yes, no: attending.no }, ...rsvpQuestions].slice(0, 8);
    }
  } else {
    blocks = without(blocks, "rsvp");
  }

  return { ...config, event, blocks, rsvpQuestions };
}

// Valori di partenza del wizard, letti dalla configurazione attuale.
export function setupDefaults(config: InviteConfig): SetupInput {
  const ev = (config.event ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const venueBlock = config.blocks?.find((b) => b.type === "venue");
  const footer = config.blocks?.find((b) => b.type === "footer");
  const hasRsvp = config.blocks?.some((b) => b.type === "rsvp") ?? false;
  return {
    title: str(ev.title),
    eventDate: str(ev.eventDate),
    venue: str(venueBlock?.props.venue) || str(ev.venue),
    address: str(ev.address),
    signature: str(footer?.props.signature),
    rsvp: hasRsvp,
    questions: hasRsvp ? config.rsvpQuestions ?? [] : [],
  };
}
