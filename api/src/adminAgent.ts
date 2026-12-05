import Anthropic from "@anthropic-ai/sdk";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { pool } from "./db";
import { loadAssistantSettings } from "./assistantSettings";

// Agente della console (solo admin, senza limiti di richieste): risponde a domande sui dati e prepara le operazioni.
// - Legge liberamente: query SQL di sola lettura (transazione READ ONLY, tempo massimo, righe limitate, niente
//   tabelle e colonne segrete) e le rotte GET della console.
// - Modifica solo attraverso le rotte della console (stesse validazioni del pannello), e mai da solo: ogni modifica
//   torna alla console come proposta, e parte solo quando l'admin preme «Conferma».
// La conoscenza (schema del database e rotte) si genera dal codice in esecuzione: resta aggiornata da sola.

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<boolean>;
export type RouteInfo = { method: string; url: string };

const MAX_STEPS = 16;
const MAX_ROWS = 200;
const MAX_RESULT = 40_000; // caratteri di un risultato passati al modello
const SECRET_TABLES = ["sessions", "access_tokens", "password_resets", "settings"];
const SECRET_COLUMNS = ["password_hash", "token_hash"];
const BLOCKED = new RegExp(`\\b(${[...SECRET_TABLES, ...SECRET_COLUMNS, "pg_\\w+", "information_schema", "set_config", "current_setting", "dblink", "lo_\\w+"].join("|")})\\b`, "i");
// Rotte che il modello non usa: caricamenti di file (multipart) e pagine HTML.
const NOT_FOR_AGENT = [/\/themes\/upload$/, /^POST \/api\/admin\/music$/, /\/view$/];

// Note sulle rotte di scrittura: cosa accetta il corpo (estratte dal codice della console).
const WRITE_NOTES = `
- POST /api/admin/users/:id/grant {product: "invitation" (Invito VIP: tutti i template + planner, Save the date e album) | "premium" (Invito Premium: tutti i template, senza planner) | "basic" (Invito base: solo template non Premium) | "planner" | "savethedate" | "album", qty: 1-10, reason: "omaggio"|"rimborso"|"prova"|…, notify: boolean (email con il link)} → acquisto da attivare per il cliente (ordine manuale). Rifiutato (409) per gli studi Pro: a loro si danno crediti con /api/admin/pro/:id/credits
- DELETE /api/admin/pending/:id → toglie un acquisto da attivare non ancora usato
- GET /api/admin/themes/health → per template: n inviti, published, days (mediana fino alla prima pubblicazione), views e rsvps medie degli online, out/in (cambi di template)
- POST /api/admin/users/:id/access-link → manda per email il link personale per entrare
- PATCH /api/admin/users/:id {role?: "admin"|"user", email?: nuova email (valida e non usata da altri), name?: nome} → anche più campi insieme
- PATCH /api/admin/invitations/:id {addAssistantBonus: 1-1000} → regala richieste BeSpoke AI all'invito | {assistantCalls: n} → imposta le richieste usate (0 = azzera) | {reopenThemeChange: true} → il cambio unico di template torna disponibile
- DELETE /api/admin/invitations/:id?confirm=<slug dell'invito> → elimina invito e risposte (irreversibile)
- PATCH /api/admin/themes/:id {enabled?: boolean, premium?: boolean, categories?: string[]}
- DELETE /api/admin/themes/:id → elimina un tema installato
- PUT /api/admin/catalog {models?, addons?, themes?: [{id, enabled, premium}]}
- PUT /api/admin/categories {categories: [...]}
- POST /api/admin/music/:id {title?, artist?, license?, enabled?} ; DELETE /api/admin/music/:id
- POST /api/admin/media/delete {names: [file…]} → elimina file orfani (quelli in uso vengono saltati) ; POST /api/admin/media/cleanup → tutti gli orfani oltre 24 h ; DELETE /api/admin/media/:name
- PUT /api/admin/assistant {model?, effort?, callLimit?, enabled?, prompt? (null = originale), caps? {photos, places, theme, structure, rsvp, colors: boolean}, maxRounds? 2-16, history? 2-40} → impostazioni di BeSpoke AI per i clienti (i campi assenti restano come sono)
- PUT /api/admin/mail {…impostazioni email} ; PUT /api/admin/mail/template {kind, template?, reset?, lang?} ; POST /api/admin/mail/test {to}
- PUT /api/admin/shopify {…id di varianti e prodotti} ; POST /api/admin/shopify/test
- POST /api/admin/pro {email, name, notify?} → nuovo studio Pro ; PATCH /api/admin/pro/:id {name?, active?: boolean (false = sospeso), plan?: {invitations, planners, renewDay 1-28, rollover}} ; POST /api/admin/pro/:id/credits {invitations?, planners?, reason?} → crediti in più (o in meno, mai sotto zero)
- DELETE /api/admin/pro/:id?confirm=<nome esatto dello studio>&products=keep|remove → elimina lo studio Pro con clienti, accessi delle coppie, movimenti e acquisti non attivati; l'account dell'utente resta. products=remove elimina anche inviti, Save the date, planner e album già creati per i clienti (irreversibile), keep (di base) li lascia all'utente. :id = user_id dello studio
- PATCH /api/admin/users/:id/crm {phone?, source?, notes?, tags?: string[]} → campi CRM del cliente (telefono, provenienza, note interne, etichette)
- POST /api/admin/events/:key/remind {kind: "activate"|"album"|"access"} → manda al cliente il promemoria (attiva l'acquisto, attiva l'album) o il link per entrare. key = chiave evento da GET /api/admin/events
- DELETE /api/admin/albums/:id?confirm=<slug>&purchase=keep|remove → elimina l'album con foto e file (purchase=remove toglie anche l'acquisto dell'album) ; PATCH /api/admin/albums/:id {photoLimit?, uploadsOpen?}
`;

const GLOSSARY = `
Dominio (Bespoke Invite, inviti digitali su misura):
- users: clienti e admin (role). Gli ordini arrivano da Shopify (webhook) o sono manuali (id che inizia con "manuale-", draft.manual).
- orders: draft.product ("invitation", "planner", "savethedate" o "album"), draft.plan ("base" = invito base, "premium" = Invito Premium senza planner, assente = Invito VIP). L'Invito VIP include planner, Save the date e album fotografico (righe separate). Un ordine pagato senza invitation_id, planner_id né album_id è «da attivare».
- albums: album fotografico (quarto prodotto). slug = pagina pubblica /f/<slug> (dal QR stampato), photo_limit = tetto di foto (0 = illimitato, di serie 50), uploads_open, guest_gallery (gli ospiti vedono tutte le foto), collegato a invitation_id o planner_id. album_photos: foto degli ospiti (guest_name, guest_key = hash della chiave del browser, hidden = nascosta agli ospiti). Il tetto si cambia con PATCH /api/admin/albums/:id {photoLimit}.
- invitations: config = bozza, published_config = versione online; edit_count ≥ 1 = pubblicato (online), slug = link /i/<slug>. status "paid". assistant_calls = richieste BeSpoke AI usate, assistant_bonus = richieste regalate o comprate oltre al limite (callLimit in console).
  config.themeId = template, config.locale = lingua principale, config.extraLocales = lingue tradotte; published_translations = versioni tradotte.
- rsvps: risposte degli ospiti (answers JSON) per invito. planners e planner_* (guests, tables, budget_items, quotes, tasks, vendors): il planner di un evento, collegato o no a un invito.
- pro_studios (user_id = utente dello studio, inv_credits, pl_credits, piano mensile), pro_clients (clienti dello studio), pro_access (coppie con accesso: can_invite vale per invito, Save the date e album; can_planner per il planner), pro_ledger (movimenti dei crediti): area Pro per wedding planner. Un credito invito crea anche il Save the date e l'album del cliente (ordini «pro-…», «pro-…-std», «pro-…-album» con pro_client_id). invitations, planners, albums e orders del cliente hanno pro_client_id.
- Eventi (CRM, GET /api/admin/events): raggruppano per cliente invito, Save the date, planner, album e acquisti da attivare. users.phone, source (provenienza), notes, tags sono i campi CRM.
- events: registro di eventi (visite, pubblicazioni, acquisti).
`;

let schemaCache: { at: number; text: string } | null = null;
async function schemaText(): Promise<string> {
  if (schemaCache && Date.now() - schemaCache.at < 10 * 60_000) return schemaCache.text;
  const { rows } = await pool.query(
    `SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`,
  );
  const byTable = new Map<string, string[]>();
  for (const r of rows as { table_name: string; column_name: string; data_type: string }[]) {
    if (SECRET_TABLES.includes(r.table_name) || SECRET_COLUMNS.includes(r.column_name)) continue;
    byTable.set(r.table_name, [...(byTable.get(r.table_name) ?? []), `${r.column_name} ${r.data_type}`]);
  }
  const text = [...byTable.entries()].map(([t, cols]) => `${t}(${cols.join(", ")})`).join("\n");
  schemaCache = { at: Date.now(), text };
  return text;
}

function routesText(routes: RouteInfo[]): string {
  const seen = new Set<string>();
  return routes
    .filter((r) => r.url.startsWith("/api/admin/") && r.method !== "HEAD" && r.method !== "OPTIONS")
    .map((r) => `${r.method} ${r.url}`)
    .filter((x) => !NOT_FOR_AGENT.some((re) => re.test(x)) && !seen.has(x) && seen.add(x))
    .sort()
    .join("\n");
}

async function systemPrompt(routes: RouteInfo[]): Promise<string> {
  return `Sei l'assistente di amministrazione della console di Bespoke Invite. Parli con l'amministratore del sito, in italiano, in modo chiaro e breve.
Aiuti a capire cosa succede (clienti, ordini, inviti, risposte, planner, studi Pro, file, impostazioni) e a fare le operazioni di gestione.

Come lavori:
- Per sapere, interroga i dati: sql_query (solo lettura, PostgreSQL) o console_get (rotte GET della console). Non inventare mai id, email o numeri: cercali.
- Mentre consulti o prepari un'operazione non scrivere commenti o ragionamenti: l'amministratore vede solo la risposta finale, breve.
- Nei path i valori dei parametri vanno codificati come in un URL (spazi = %20, «&» = %26…), es. ?confirm=Studio%20test.
- Per cambiare qualcosa usa SOLO console_action, una per volta. Non viene eseguita subito: l'amministratore vede la proposta e la conferma o la annulla. Prima di proporla, verifica i dati (esistenza, id giusto) e spiega in una frase cosa farà.
- Operazioni irreversibili (eliminare inviti, temi, file): ricordalo esplicitamente nel riepilogo.
- Rispondi con i risultati in forma leggibile (elenchi brevi, numeri, nomi). Mostra email e dati personali solo quando servono alla domanda.
- Non hai accesso a password, token, sessioni né ai segreti delle impostazioni: se te li chiedono, dillo.
- Date e ore del database sono in UTC.
${GLOSSARY}
Schema del database (tabelle e colonne leggibili):
${await schemaText()}

Rotte della console (le GET con console_get, le altre con console_action; :id va sostituito):
${routesText(routes)}

Corpi delle principali rotte di scrittura:
${WRITE_NOTES}`;
}

const TOOLS: Anthropic.Tool[] = [
  {
    name: "sql_query",
    description: "Esegue UNA query SQL di sola lettura (SELECT o WITH … SELECT) sul database PostgreSQL e restituisce al massimo 200 righe in JSON. Tempo massimo 5 secondi. Tabelle e colonne segrete non sono accessibili.",
    input_schema: { type: "object", properties: { sql: { type: "string", description: "Una sola istruzione SELECT, senza punto e virgola finale." } }, required: ["sql"], additionalProperties: false },
  },
  {
    name: "console_get",
    description: "Chiama una rotta GET della console (path che inizia con /api/admin/, con eventuale query string) e restituisce la risposta JSON.",
    input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false },
  },
  {
    name: "console_action",
    description: "Propone una modifica tramite una rotta della console (POST, PUT, PATCH o DELETE su /api/admin/…). NON viene eseguita subito: l'amministratore vede il riepilogo e la conferma o la annulla; il risultato arriva dopo. Una sola per messaggio.",
    input_schema: {
      type: "object",
      properties: {
        method: { type: "string", enum: ["POST", "PUT", "PATCH", "DELETE"] },
        path: { type: "string", description: "Path completo, es. /api/admin/users/<id>/grant" },
        body: { type: "string", description: "Corpo JSON della richiesta come testo ({} se non serve)." },
        summary: { type: "string", description: "Cosa farà, in una frase per l'amministratore (es. «Assegno un Invito VIP in omaggio a mario@…»)." },
      },
      required: ["method", "path", "body", "summary"],
      additionalProperties: false,
    },
  },
];

const clip = (s: string) => (s.length > MAX_RESULT ? `${s.slice(0, MAX_RESULT)}\n… (risultato tagliato)` : s);
const validPath = (p: string) => /^\/api\/admin\/[A-Za-z0-9/_\-.:?=&%,@+]*$/.test(p) && !p.includes("..");

async function runSql(sql: string): Promise<string> {
  const q = sql.trim().replace(/;+\s*$/, "");
  if (!/^(select|with)\b/i.test(q)) return "Errore: solo SELECT (o WITH … SELECT).";
  if (q.includes(";")) return "Errore: una sola istruzione.";
  if (BLOCKED.test(q)) return "Errore: la query usa tabelle o colonne non accessibili (sessioni, token, password, impostazioni, cataloghi di sistema).";
  const client = await pool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = 5000");
    const { rows } = await client.query(`SELECT * FROM (${q}) AS risultato LIMIT ${MAX_ROWS}`);
    return clip(JSON.stringify({ rows: rows.length, data: rows }));
  } catch (e) {
    return `Errore SQL: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }
}

// Le chiamate alla console passano per Fastify con le credenziali dell'admin che sta usando la chat.
async function callConsole(app: FastifyInstance, req: FastifyRequest, method: string, path: string, body?: unknown): Promise<string> {
  if (!validPath(path)) return "Errore: path non valido (deve iniziare con /api/admin/).";
  if (NOT_FOR_AGENT.some((re) => re.test(`${method} ${path.split("?")[0]}`) || re.test(path.split("?")[0]!))) return "Errore: questa operazione si fa dal pannello (caricamento di file o pagina HTML).";
  const headers: Record<string, string> = {};
  if (req.headers.cookie) headers.cookie = req.headers.cookie;
  if (req.headers.authorization) headers.authorization = req.headers.authorization;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await app.inject({ method: method as "GET", url: path, headers, payload: body === undefined ? undefined : JSON.stringify(body) });
  return clip(`HTTP ${res.statusCode}\n${res.body}`);
}

type Pending = { id: string; method: string; path: string; body: unknown; summary: string };
type Msg = Anthropic.MessageParam;

export function registerAdminAgent(app: FastifyInstance, requireAdmin: Guard, routes: RouteInfo[]) {
  app.post("/api/admin/agent", { bodyLimit: 4 * 1024 * 1024 }, async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    if (!process.env.ANTHROPIC_KEY) return reply.code(503).send({ error: "BeSpoke AI non è configurato sul server" });
    const b = (req.body ?? {}) as { messages?: unknown; decision?: { approve?: unknown; pending?: Pending; partial?: unknown } };
    if (!Array.isArray(b.messages) || b.messages.length === 0 || b.messages.length > 400) return reply.code(400).send({ error: "Conversazione non valida" });
    const messages = b.messages as Msg[];

    // Risposta a una proposta: si esegue (o si annulla) e il risultato torna al modello insieme agli altri risultati.
    if (b.decision?.pending) {
      const p = b.decision.pending;
      const outcome = b.decision.approve === true
        ? await callConsole(app, req, String(p.method), String(p.path), p.body ?? {})
        : "L'amministratore ha annullato questa operazione: non è stata eseguita.";
      const partial = Array.isArray(b.decision.partial) ? (b.decision.partial as Anthropic.ToolResultBlockParam[]) : [];
      messages.push({ role: "user", content: [...partial, { type: "tool_result", tool_use_id: String(p.id), content: outcome }] });
    }

    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_KEY, timeout: 120_000, maxRetries: 2 });
    const { model } = (await loadAssistantSettings()).settings;
    const system = await systemPrompt(routes);
    for (let step = 0; step < MAX_STEPS; step++) {
      let response: Anthropic.Message;
      try {
        response = await client.messages.create({
        model,
        max_tokens: 16000,
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        tools: TOOLS,
        output_config: { effort: "medium" },
        messages,
        });
      } catch (e) {
        req.log.warn({ err: e }, "agente della console: chiamata al modello non riuscita");
        return reply.code(502).send({ error: "BeSpoke AI non ha risposto, riprova tra poco.", messages });
      }
      if (response.stop_reason === "refusal") {
        messages.push({ role: "assistant", content: [{ type: "text", text: "Non posso aiutare con questa richiesta." }] });
        return { messages };
      }
      messages.push({ role: "assistant", content: response.content });
      if (response.stop_reason !== "tool_use") return { messages };

      const results: Anthropic.ToolResultBlockParam[] = [];
      let pending: Pending | null = null;
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        const input = block.input as Record<string, unknown>;
        if (block.name === "sql_query") results.push({ type: "tool_result", tool_use_id: block.id, content: await runSql(String(input.sql ?? "")) });
        else if (block.name === "console_get") results.push({ type: "tool_result", tool_use_id: block.id, content: await callConsole(app, req, "GET", String(input.path ?? "")) });
        else if (block.name === "console_action" && !pending) {
          let body: unknown = {};
          try { body = JSON.parse(String(input.body || "{}")); } catch { body = null; }
          const method = String(input.method ?? "");
          const path = String(input.path ?? "");
          if (body === null) results.push({ type: "tool_result", tool_use_id: block.id, content: "Errore: body non è JSON valido.", is_error: true });
          else if (!["POST", "PUT", "PATCH", "DELETE"].includes(method) || !validPath(path)) results.push({ type: "tool_result", tool_use_id: block.id, content: "Errore: metodo o path non validi (il path inizia con /api/admin/ e i valori vanno codificati come in un URL: spazi = %20).", is_error: true });
          else pending = { id: block.id, method, path, body, summary: String(input.summary ?? "") };
        } else results.push({ type: "tool_result", tool_use_id: block.id, content: "Una sola operazione per volta: riproponila dopo la conferma della precedente.", is_error: true });
      }
      if (pending) return { messages, pending, partial: results };
      messages.push({ role: "user", content: results });
    }
    messages.push({ role: "assistant", content: [{ type: "text", text: "Mi sono fermato: troppi passaggi in una sola richiesta. Dimmi come proseguire." }] });
    return { messages };
  });
}
