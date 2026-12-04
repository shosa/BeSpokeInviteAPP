import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import PDFDocument from "pdfkit";
import { EVENT_TYPES } from "@inviteme/shared";
import { pool } from "./db";
import { themes } from "./catalog";
import { createAccessToken, currentUser } from "./auth";
import { accessEmail, appUrl, renderMail, sendMail } from "./mail";
import { getMailTemplate } from "./mailTemplates";
import { getShopifyIds } from "./shopifySettings";
import { getLastMailResult } from "./mailSettings";
import { loadAssistantSettings } from "./assistantSettings";
import { buildXlsx, type Cell } from "./xlsx";

// Console, CRM: l'«evento» raccoglie il cliente e tutto ciò che ha comprato per la stessa occasione (invito, Save the
// date, planner, album e gli acquisti ancora da attivare). Non è una tabella: si ricava ogni volta dai collegamenti
// che esistono già (planner e album collegati all'invito, righe dello stesso ordine Shopify, stessa data).
// Chiave dell'evento: «i-<invito>», «p-<planner>», «a-<album>», «s-<save the date>» oppure «u-<cliente>» quando il
// cliente ha solo acquisti da attivare.
//
// Campi CRM del cliente (users): telefono, provenienza, note interne ed etichette, scritti dalla console. Il telefono
// e i codici sconto arrivano anche dagli ordini Shopify.

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<boolean>;
type Product = "invitation" | "savethedate" | "planner" | "album";
type State = "on" | "work" | "todo" | "off";
type Stage = "todo" | "prep" | "live" | "active" | "done";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;

type UserRow = { id: string; email: string; name: string; role: string; pro: boolean; phone: string; source: string; notes: string; tags: string[]; created_at: Date };
type InvRow = {
  id: string; slug: string; user_id: string; tier: string; edit_count: number; views: number; created_at: Date; last_published_at: Date | null; last_edit_at: Date | null;
  theme: string | null; title: string | null; event_date: string | null; venue: string | null; address: string | null; event_type: string | null; locale: string | null;
  extra_locales: string[] | null; assistant_calls: number; assistant_bonus: number; rsvps: number; rsvp_yes: number; people: number; live: boolean;
};
type PlRow = { id: string; user_id: string; invitation_id: string | null; title: string; event_date: string | null; venue: string; event_type: string | null; created_at: Date; tasks: number; tasks_done: number; vendors: number; guests: number; budget_cents: number };
type AlRow = { id: string; slug: string; user_id: string; invitation_id: string | null; planner_id: string | null; title: string; event_date: string | null; venue: string; event_type: string; photo_limit: number; uploads_open: boolean; created_at: Date; photos: number; guests: number };
type OrdRow = { id: string; user_id: string | null; invitation_id: string | null; planner_id: string | null; album_id: string | null; amount_cents: number; currency: string; source: string; status: string; kind: string; product: string; event_type: string | null; created_at: Date; discount_codes: string[] | null; manual: boolean };

export type CrmEvent = {
  key: string; userId: string; title: string; type: string; date: string | null; venue: string;
  customer: { id: string; name: string; email: string; phone: string; source: string; tags: string[]; pro: boolean };
  products: Record<Product, State>; stage: Stage; spentCents: number; discountCodes: string[]; createdAt: string; pendingSince: string | null;
  inv?: InvRow; std?: InvRow; pl?: PlRow; al?: AlRow; pending: OrdRow[]; orders: OrdRow[]; lastActivity: string | null;
};

const productOf = (o: OrdRow): Product => (o.product === "planner" ? "planner" : o.product === "savethedate" ? "savethedate" : o.product === "album" ? "album" : "invitation");
const isPending = (o: OrdRow) => o.source === "shopify" && o.status === "paid" && !o.invitation_id && !o.planner_id && !o.album_id && ["invitation", "savethedate", "planner", "album"].includes(productOf(o)) && o.product !== "ai_credits";
// Le righe di uno stesso ordine Shopify: «13609690956121», «13609690956121-album», «13609690956121-std»…
const baseOf = (id: string) => (/^\d+(-|$)/.test(id) ? id.split("-")[0] : id);
const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const today = () => new Date().toISOString().slice(0, 10);
const typeLabel = (id: string) => EVENT_TYPES.find((e) => e.id === id)?.label ?? "Evento";

async function loadAll() {
  const [users, invs, pls, als, ords] = await Promise.all([
    pool.query<UserRow>("SELECT u.id, u.email, u.name, u.role, u.phone, u.source, u.notes, u.tags, u.created_at, EXISTS (SELECT 1 FROM pro_studios ps WHERE ps.user_id = u.id) AS pro FROM users u"),
    pool.query<InvRow>(`SELECT i.id, i.slug, i.user_id, i.tier, i.edit_count, i.views, i.created_at, i.last_published_at, i.last_edit_at,
        i.config->>'themeId' AS theme, i.config->'event'->>'title' AS title, i.config->'event'->>'eventDate' AS event_date,
        i.config->'event'->>'venue' AS venue, i.config->'event'->>'address' AS address, i.config->>'eventType' AS event_type,
        i.config->>'locale' AS locale, ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(i.config->'extraLocales') = 'array' THEN i.config->'extraLocales' ELSE '[]'::jsonb END)) AS extra_locales,
        i.assistant_calls, i.assistant_bonus, (i.editor_seen_at > now() - interval '90 seconds') AS live,
        (SELECT count(*)::int FROM rsvps r WHERE r.invitation_id = i.id) AS rsvps,
        (SELECT count(*)::int FROM rsvps r WHERE r.invitation_id = i.id AND r.answers->>'attending' = 'true') AS rsvp_yes,
        (SELECT COALESCE(sum(CASE WHEN r.answers->>'guests' ~ '^[0-9]{1,3}$' THEN GREATEST((r.answers->>'guests')::int, 1) ELSE 1 END), 0)::int
           FROM rsvps r WHERE r.invitation_id = i.id AND r.answers->>'attending' = 'true') AS people
      FROM invitations i`),
    pool.query<PlRow>(`SELECT p.id, p.user_id, p.invitation_id, p.title, to_char(p.event_date, 'YYYY-MM-DD') AS event_date, p.venue, p.event_type, p.created_at,
        (SELECT count(*)::int FROM planner_tasks t WHERE t.planner_id = p.id) AS tasks,
        (SELECT count(*)::int FROM planner_tasks t WHERE t.planner_id = p.id AND t.done) AS tasks_done,
        (SELECT count(*)::int FROM planner_vendors v WHERE v.planner_id = p.id) AS vendors,
        (SELECT count(*)::int FROM planner_guests g WHERE g.planner_id = p.id) AS guests,
        CASE WHEN p.data->>'budgetCents' ~ '^[0-9]+$' THEN (p.data->>'budgetCents')::bigint ELSE 0 END::float8 AS budget_cents
      FROM planners p`),
    pool.query<AlRow>(`SELECT a.id, a.slug, a.user_id, a.invitation_id, a.planner_id, a.title, to_char(a.event_date, 'YYYY-MM-DD') AS event_date, a.venue, a.event_type,
        a.photo_limit, a.uploads_open, a.created_at,
        (SELECT count(*)::int FROM album_photos p WHERE p.album_id = a.id) AS photos,
        (SELECT count(DISTINCT guest_key)::int FROM album_photos p WHERE p.album_id = a.id) AS guests
      FROM albums a`),
    pool.query<OrdRow>(`SELECT o.id, COALESCE(o.user_id, i.user_id, p.user_id, a.user_id) AS user_id, o.invitation_id, o.planner_id, o.album_id, o.amount_cents, o.currency,
        o.source, o.status, o.kind, COALESCE(o.draft->>'product', 'invitation') AS product, o.draft->>'eventType' AS event_type, o.created_at, o.discount_codes,
        (o.draft ? 'manual') AS manual
      FROM orders o LEFT JOIN invitations i ON i.id = o.invitation_id LEFT JOIN planners p ON p.id = o.planner_id LEFT JOIN albums a ON a.id = o.album_id
      WHERE o.status = 'paid'`),
  ]);
  return { users: users.rows, invs: invs.rows, pls: pls.rows, als: als.rows, ords: ords.rows };
}

type Draft = { key: string; userId: string; inv?: InvRow; std?: InvRow; pl?: PlRow; al?: AlRow; pending: OrdRow[]; orders: Map<string, OrdRow> };

// Raggruppa prodotti e acquisti in eventi.
export async function buildEvents(): Promise<CrmEvent[]> {
  const { users, invs, pls, als, ords } = await loadAll();
  const userById = new Map(users.map((u) => [u.id, u]));
  const evs: Draft[] = [];
  const byInv = new Map<string, Draft>();
  const byPl = new Map<string, Draft>();
  const byAl = new Map<string, Draft>();
  const add = (d: Omit<Draft, "pending" | "orders">) => {
    const e: Draft = { ...d, pending: [], orders: new Map() };
    evs.push(e);
    return e;
  };
  const sorted = <T extends { created_at: Date }>(xs: T[]) => [...xs].sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at));

  for (const i of sorted(invs.filter((x) => x.tier !== "save_the_date"))) byInv.set(i.id, add({ key: `i-${i.id}`, userId: i.user_id, inv: i }));
  for (const p of sorted(pls)) {
    const host = p.invitation_id ? byInv.get(p.invitation_id) : undefined;
    if (host && !host.pl) { host.pl = p; byPl.set(p.id, host); } else byPl.set(p.id, add({ key: `p-${p.id}`, userId: p.user_id, pl: p }));
  }
  // Save the date: con l'invito dello stesso cliente e della stessa data; se il cliente ha un solo invito senza Save the date, con quello.
  const stds = sorted(invs.filter((x) => x.tier === "save_the_date"));
  for (const s of stds) {
    const mine = evs.filter((e) => e.userId === s.user_id && e.inv && !e.std);
    const host = mine.find((e) => s.event_date && e.inv?.event_date === s.event_date) ?? (mine.length === 1 ? mine[0] : undefined);
    if (host) { host.std = s; byInv.set(s.id, host); } else byInv.set(s.id, add({ key: `s-${s.id}`, userId: s.user_id, std: s }));
  }
  for (const a of sorted(als)) {
    const host = (a.invitation_id ? byInv.get(a.invitation_id) : undefined) ?? (a.planner_id ? byPl.get(a.planner_id) : undefined);
    if (host && !host.al) { host.al = a; byAl.set(a.id, host); } else byAl.set(a.id, add({ key: `a-${a.id}`, userId: a.user_id, al: a }));
  }

  // Ordini collegati a un prodotto.
  const byBase = new Map<string, Draft>();
  for (const o of ords) {
    const host = (o.invitation_id ? byInv.get(o.invitation_id) : undefined) ?? (o.planner_id ? byPl.get(o.planner_id) : undefined) ?? (o.album_id ? byAl.get(o.album_id) : undefined);
    if (!host) continue;
    host.orders.set(o.id, o);
    if (o.source === "shopify" && !o.manual) byBase.set(baseOf(o.id), host);
  }
  // Acquisti da attivare: con le altre righe dello stesso ordine Shopify; altrimenti con l'evento più recente del
  // cliente a cui manca quel prodotto; altrimenti in un evento «da attivare» del cliente.
  const has = (e: Draft, p: Product) => (p === "invitation" ? e.inv : p === "savethedate" ? e.std : p === "planner" ? e.pl : e.al) || e.pending.some((x) => productOf(x) === p);
  const loose = new Map<string, Draft>();
  for (const o of sorted(ords.filter(isPending))) {
    if (!o.user_id) continue;
    const p = productOf(o);
    let host = byBase.get(baseOf(o.id));
    if (host && has(host, p)) host = undefined;
    if (!host) host = [...evs].reverse().find((e) => e.userId === o.user_id && e.key[0] !== "u" && !has(e, p));
    if (!host) {
      host = [...loose.values()].find((e) => e.userId === o.user_id && !has(e, p));
      if (!host) {
        const n = [...loose.values()].filter((e) => e.userId === o.user_id).length;
        // Più eventi «da attivare» dello stesso cliente (es. due inviti comprati insieme): chiave con l'ordine.
        host = add({ key: n ? `u-${o.user_id}~${o.id}` : `u-${o.user_id}`, userId: o.user_id });
        loose.set(host.key, host);
      }
    }
    host.pending.push(o);
    host.orders.set(o.id, o);
    if (o.source === "shopify" && !o.manual && !byBase.has(baseOf(o.id))) byBase.set(baseOf(o.id), host);
  }
  // Altre righe pagate dello stesso ordine (ricariche AI, righe già attivate altrove non contano due volte).
  for (const o of ords) {
    if (o.source !== "shopify" || o.manual) continue;
    const host = byBase.get(baseOf(o.id));
    if (host && !evs.some((e) => e !== host && e.orders.has(o.id))) host.orders.set(o.id, o);
  }

  const now = today();
  return evs.flatMap((e): CrmEvent[] => {
    const u = userById.get(e.userId);
    if (!u) return [];
    const st = (x: InvRow | undefined, p: Product): State => (x ? (x.edit_count >= 1 ? "on" : "work") : e.pending.some((o) => productOf(o) === p) ? "todo" : "off");
    const products: Record<Product, State> = {
      invitation: st(e.inv, "invitation"),
      savethedate: st(e.std, "savethedate"),
      planner: e.pl ? "on" : e.pending.some((o) => productOf(o) === "planner") ? "todo" : "off",
      album: e.al ? "on" : e.pending.some((o) => productOf(o) === "album") ? "todo" : "off",
    };
    const rawDate = e.inv?.event_date ?? e.pl?.event_date ?? e.std?.event_date ?? e.al?.event_date ?? null;
    const date = rawDate && DATE.test(rawDate) ? rawDate : null;
    const anyProduct = Boolean(e.inv || e.std || e.pl || e.al);
    const stage: Stage = !anyProduct ? "todo" : date && date < now ? "done" : e.inv ? (e.inv.edit_count >= 1 ? "live" : "prep") : e.std && e.std.edit_count >= 1 ? "live" : e.std ? "prep" : "active";
    const orders = [...e.orders.values()].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at));
    const times = [e.inv?.created_at, e.std?.created_at, e.pl?.created_at, e.al?.created_at, ...orders.map((o) => o.created_at)].filter(Boolean).map((d) => +new Date(d as Date));
    const recent = [e.inv?.last_edit_at, e.std?.last_edit_at, e.inv?.last_published_at, ...times.map((t) => new Date(t))].filter(Boolean).map((d) => +new Date(d as Date));
    const type = e.inv?.event_type ?? e.pl?.event_type ?? e.al?.event_type ?? e.std?.event_type ?? e.pending[0]?.event_type ?? "wedding";
    const title = e.inv?.title || e.pl?.title || e.al?.title || e.std?.title || "";
    const venue = [e.inv?.venue, e.inv?.address, e.pl?.venue, e.al?.venue, e.std?.venue].find((v) => v && v.trim()) ?? "";
    return [{
      key: e.key, userId: u.id, title, type, date, venue,
      customer: { id: u.id, name: u.name, email: u.email, phone: u.phone, source: u.source, tags: u.tags ?? [], pro: Boolean(u.pro) },
      products, stage,
      spentCents: orders.reduce((s, o) => s + (Number(o.amount_cents) || 0), 0),
      discountCodes: [...new Set(orders.flatMap((o) => o.discount_codes ?? []))],
      createdAt: new Date(times.length ? Math.min(...times) : +new Date(u.created_at)).toISOString(),
      pendingSince: e.pending.length ? iso(e.pending.map((o) => o.created_at).sort((a, b) => +new Date(a) - +new Date(b))[0]) : null,
      inv: e.inv, std: e.std, pl: e.pl, al: e.al, pending: e.pending, orders,
      lastActivity: recent.length ? new Date(Math.max(...recent)).toISOString() : null,
    }];
  });
}

// Riga dell'elenco (senza i dati interni).
function rowOf(e: CrmEvent) {
  return {
    key: e.key, title: e.title, type: e.type, date: e.date, venue: e.venue, customer: e.customer, products: e.products, stage: e.stage,
    spentCents: e.spentCents, discountCodes: e.discountCodes, createdAt: e.createdAt, pendingSince: e.pendingSince, lastActivity: e.lastActivity,
    rsvps: e.inv?.rsvps ?? 0, people: e.inv?.people ?? 0, idleSince: e.inv && e.inv.edit_count === 0 ? iso(e.inv.last_edit_at ?? e.inv.created_at) : null,
  };
}

type NextAction = { kind: "activate" | "album" | "access" | "review" | null; text: string } | null;
function nextAction(e: CrmEvent): NextAction {
  const now = Date.now();
  const days = (d: string | Date | null | undefined) => (d ? Math.floor((now - +new Date(d)) / DAY) : 0);
  const until = e.date ? Math.ceil((+new Date(`${e.date}T12:00:00`) - now) / DAY) : null;
  const pendingInv = e.pending.find((o) => productOf(o) !== "album");
  if (pendingInv && days(pendingInv.created_at) >= 3) return { kind: "activate", text: `Acquisto non attivato da ${days(pendingInv.created_at)} giorni: mandare il promemoria con il link di accesso.` };
  if (e.products.album === "todo" && (until === null || until >= 0)) return { kind: "album", text: "L'album fotografico non è ancora attivato: mandare il promemoria per attivarlo e stampare il QR." };
  if (e.inv && e.inv.edit_count === 0 && days(e.inv.last_edit_at ?? e.inv.created_at) >= 7) return { kind: "access", text: `Invito mai pubblicato, fermo da ${days(e.inv.last_edit_at ?? e.inv.created_at)} giorni: mandare il link per rientrare.` };
  if (until !== null && until < 0 && until >= -30) return { kind: "review", text: "Evento concluso da poco: chiedere una recensione e proporre l'album, se non c'è." };
  if (e.pending.length) return { kind: "activate", text: "C'è un acquisto da attivare: il cliente lo trova nella sua area." };
  return null;
}

const STAGE_LABEL: Record<Stage, string> = { todo: "Acquisto da attivare", prep: "In preparazione", live: "Invito online", active: "In uso", done: "Concluso · follow-up" };
const STATE_LABEL: Record<State, string> = { on: "attivo", work: "in preparazione", todo: "da attivare", off: "—" };

function exportRows(list: CrmEvent[]): { header: string[]; rows: Cell[][] } {
  const header = ["Evento", "Tipo", "Data", "Luogo", "Cliente", "Email", "Telefono", "Invito", "Save the date", "Planner", "Album", "Fase", "Provenienza", "Etichette", "Codici sconto", "Speso (€)", "Creato"];
  const rows = list.map((e): Cell[] => [
    e.title || (e.stage === "todo" ? "Acquisto da attivare" : "Senza titolo"), typeLabel(e.type), e.date, e.venue, e.customer.name, e.customer.email, e.customer.phone,
    STATE_LABEL[e.products.invitation], STATE_LABEL[e.products.savethedate], STATE_LABEL[e.products.planner], STATE_LABEL[e.products.album],
    STAGE_LABEL[e.stage], e.customer.source, e.customer.tags.join(", "), e.discountCodes.join(", "), Math.round(e.spentCents) / 100, e.createdAt.slice(0, 10),
  ]);
  return { header, rows };
}

function buildPdf(list: CrmEvent[], title: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: "landscape", margins: { top: 36, left: 32, right: 32, bottom: 36 }, info: { Title: title, Author: "Bespoke Invite" } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const INK = "#1c1917", SOFT = "#78716c", LINE = "#e7e5e4", ACCENT = "#8a6427";
    const cols = [
      { h: "Evento", w: 128 }, { h: "Data", w: 58 }, { h: "Cliente", w: 120 }, { h: "Telefono", w: 76 },
      { h: "Prodotti", w: 118 }, { h: "Fase", w: 92 }, { h: "Provenienza", w: 70 }, { h: "Etichette", w: 0 }, { h: "Speso", w: 56 },
    ];
    const width = doc.page.width - 64;
    const fixed = cols.reduce((s, c) => s + c.w, 0);
    cols[7].w = Math.max(60, width - fixed);
    doc.font("Helvetica-Bold").fontSize(8).fillColor(ACCENT).text("BESPOKE INVITE · CONSOLE", 32, 36, { characterSpacing: 1.4 });
    doc.font("Helvetica-Bold").fontSize(18).fillColor(INK).text(title, 32, 50);
    doc.font("Helvetica").fontSize(9).fillColor(SOFT).text(`${list.length} eventi · esportato il ${new Date().toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" })}`, 32, 74);
    let y = 98;
    const head = () => {
      let x = 32;
      doc.rect(32, y, width, 18).fill("#fafaf9");
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor(SOFT);
      for (const c of cols) { doc.text(c.h.toUpperCase(), x + 4, y + 6, { width: c.w - 8, characterSpacing: 0.6, lineBreak: false }); x += c.w; }
      y += 18;
    };
    head();
    const prodText = (e: CrmEvent) => {
      const p: [string, State][] = [["Invito", e.products.invitation], ["StD", e.products.savethedate], ["Planner", e.products.planner], ["Album", e.products.album]];
      return p.filter(([, s]) => s !== "off").map(([n, s]) => `${n}${s === "todo" ? " (da attivare)" : s === "work" ? " (bozza)" : ""}`).join(", ") || "—";
    };
    for (const e of list) {
      const cells: [string, string?][] = [
        [e.title || (e.stage === "todo" ? "Acquisto da attivare" : "Senza titolo"), `${typeLabel(e.type)}${e.venue ? ` · ${e.venue}` : ""}`],
        [e.date ? new Date(`${e.date}T12:00:00`).toLocaleDateString("it-IT", { day: "numeric", month: "short", year: "numeric" }) : "—"],
        [e.customer.name, e.customer.email], [e.customer.phone || "—"], [prodText(e)], [STAGE_LABEL[e.stage]], [e.customer.source || "—"],
        [e.customer.tags.join(", ") || "—"], [`€ ${(e.spentCents / 100).toLocaleString("it-IT", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`],
      ];
      doc.fontSize(8.5);
      const h = Math.max(...cells.map(([a, b], i) => doc.font("Helvetica").heightOfString(a, { width: cols[i].w - 8 }) + (b ? doc.heightOfString(b, { width: cols[i].w - 8 }) + 1 : 0))) + 10;
      if (y + h > doc.page.height - 36) { doc.addPage(); y = 36; head(); }
      let x = 32;
      cells.forEach(([a, b], i) => {
        doc.font(i === 0 ? "Helvetica-Bold" : "Helvetica").fontSize(8.5).fillColor(INK).text(a, x + 4, y + 5, { width: cols[i].w - 8, align: i === 8 ? "right" : "left" });
        if (b) doc.font("Helvetica").fontSize(7.5).fillColor(SOFT).text(b, x + 4, doc.y + 1, { width: cols[i].w - 8 });
        x += cols[i].w;
      });
      y += h;
      doc.moveTo(32, y).lineTo(32 + width, y).lineWidth(0.5).strokeColor(LINE).stroke();
    }
    doc.end();
  });
}

const clean = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);
export const cleanPhone = (v: unknown) => clean(v, 40).replace(/[^0-9+()./\s-]/g, "").trim();

export function registerAdminEvents(app: FastifyInstance, requireAdmin: Guard) {
  app.get("/api/admin/events", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const list = await buildEvents();
    const sources = [...new Set(list.map((e) => e.customer.source).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const { rows } = await pool.query("SELECT DISTINCT unnest(tags) AS t FROM users ORDER BY 1");
    return { events: list.map(rowOf), sources, tags: rows.map((r) => r.t as string) };
  });

  app.get<{ Params: { key: string } }>("/api/admin/events/:key", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const e = (await buildEvents()).find((x) => x.key === req.params.key);
    if (!e) return reply.code(404).send({ error: "Evento non trovato" });
    const { rows: users } = await pool.query("SELECT id, email, name, role, phone, source, notes, tags, created_at FROM users WHERE id = $1", [e.userId]);
    const u = users[0];
    const invIds = [e.inv?.id, e.std?.id].filter(Boolean) as string[];
    const aiLimit = (await loadAssistantSettings()).settings.callLimit;
    const themeName = (id: string | null) => themes().find((t) => t.manifest.id === id)?.manifest.name ?? id ?? "";
    const firstPublish = invIds.length
      ? (await pool.query("SELECT invitation_id, min(created_at) AS at FROM invitation_edits WHERE kind = 'publish' AND invitation_id = ANY($1::uuid[]) GROUP BY 1", [invIds])).rows
      : [];
    const pubAt = (id?: string) => iso(firstPublish.find((r) => r.invitation_id === id)?.at);

    // Cronologia: ordini, attivazioni, pubblicazioni, risposte e foto (raggruppate per giorno), azioni della console.
    type Item = { at: string; cat: "order" | "edit" | "guest" | "email" | "admin"; title: string; detail: string };
    const items: Item[] = [];
    const PRODUCT: Record<string, string> = { invitation: "Invito", savethedate: "Save the date", planner: "Planner", album: "Album fotografico", ai_credits: "Ricarica BeSpoke AI" };
    for (const o of e.orders) items.push({ at: iso(o.created_at)!, cat: "order", title: o.manual ? "Acquisto assegnato dalla console" : o.source === "shopify" ? "Ordine Shopify" : "Ordine", detail: [PRODUCT[o.product] ?? o.product, o.discount_codes?.length ? `codice ${o.discount_codes.join(", ")}` : ""].filter(Boolean).join(" · ") });
    if (e.inv) items.push({ at: iso(e.inv.created_at)!, cat: "edit", title: "Invito attivato", detail: `template ${themeName(e.inv.theme)}` });
    if (e.std) items.push({ at: iso(e.std.created_at)!, cat: "edit", title: "Save the date attivato", detail: `template ${themeName(e.std.theme)}` });
    if (e.pl) items.push({ at: iso(e.pl.created_at)!, cat: "edit", title: "Planner attivato", detail: e.pl.title });
    if (e.al) items.push({ at: iso(e.al.created_at)!, cat: "edit", title: "Album attivato", detail: e.al.photo_limit ? `tetto ${e.al.photo_limit} foto` : "foto illimitate" });
    if (invIds.length) {
      const [pubs, rs, evs] = await Promise.all([
        pool.query("SELECT e.invitation_id, e.created_at, e.sections FROM invitation_edits e WHERE e.kind = 'publish' AND e.invitation_id = ANY($1::uuid[]) ORDER BY e.created_at DESC LIMIT 30", [invIds]),
        pool.query(`SELECT date_trunc('day', created_at) AS day, max(created_at) AS at, count(*)::int AS n, count(*) FILTER (WHERE answers->>'attending' = 'true')::int AS yes
                    FROM rsvps WHERE invitation_id = ANY($1::uuid[]) GROUP BY 1 ORDER BY 1 DESC LIMIT 30`, [invIds]),
        pool.query("SELECT type, created_at FROM events WHERE (invitation_id = ANY($1::uuid[]) OR user_id = $2) AND type NOT IN ('invitation_viewed', 'rsvp_submitted', 'order_paid') ORDER BY created_at DESC LIMIT 30", [invIds, e.userId]),
      ]);
      for (const p of pubs.rows) items.push({ at: iso(p.created_at)!, cat: "edit", title: p.invitation_id === e.std?.id ? "Save the date pubblicato" : "Invito pubblicato", detail: (p.sections as string[]).length ? `sezioni: ${(p.sections as string[]).slice(0, 4).join(", ")}` : "" });
      for (const r of rs.rows) items.push({ at: iso(r.at)!, cat: "guest", title: r.n === 1 ? "1 nuova risposta" : `${r.n} nuove risposte`, detail: `${r.yes} sì, ${r.n - r.yes} no` });
      for (const x of evs.rows) items.push(eventItem(x.type, x.created_at));
    } else {
      const { rows } = await pool.query("SELECT type, created_at FROM events WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30", [e.userId]);
      for (const x of rows) items.push(eventItem(x.type, x.created_at));
    }
    if (e.al) {
      const { rows } = await pool.query(`SELECT max(created_at) AS at, count(*)::int AS n, count(DISTINCT guest_key)::int AS g FROM album_photos WHERE album_id = $1
                                         GROUP BY date_trunc('day', created_at) ORDER BY 1 DESC LIMIT 20`, [e.al.id]);
      for (const r of rows) items.push({ at: iso(r.at)!, cat: "guest", title: r.n === 1 ? "1 foto caricata" : `${r.n} foto caricate`, detail: r.g === 1 ? "da 1 ospite" : `da ${r.g} ospiti` });
    }
    items.sort((a, b) => b.at.localeCompare(a.at));

    const stdViews = e.std?.views ?? 0;
    return {
      event: rowOf(e),
      typeLabel: typeLabel(e.type),
      customer: { id: u.id, email: u.email, name: u.name, role: u.role, phone: u.phone, source: u.source, notes: u.notes, tags: u.tags ?? [], createdAt: iso(u.created_at) },
      derived: {
        names: e.inv?.title || e.std?.title || null,
        place: [e.inv?.venue || e.std?.venue || e.pl?.venue || e.al?.venue, e.inv?.address].filter(Boolean).join(" · ") || null,
        languages: e.inv ? [e.inv.locale ?? "it", ...(e.inv.extra_locales ?? [])] : e.std ? [e.std.locale ?? "it", ...(e.std.extra_locales ?? [])] : [],
      },
      steps: {
        purchased: iso(e.orders.length ? e.orders[e.orders.length - 1].created_at : null),
        activated: iso([e.inv?.created_at, e.std?.created_at, e.pl?.created_at, e.al?.created_at].filter(Boolean).sort((a, b) => +new Date(a as Date) - +new Date(b as Date))[0] ?? null),
        online: pubAt(e.inv?.id) ?? pubAt(e.std?.id),
      },
      invitation: e.inv ? { id: e.inv.id, slug: e.inv.slug, theme: themeName(e.inv.theme), published: e.inv.edit_count >= 1, views: e.inv.views, rsvps: e.inv.rsvps, yes: e.inv.rsvp_yes, people: e.inv.people, ai: e.inv.assistant_calls, aiLimit: aiLimit + (e.inv.assistant_bonus ?? 0), live: e.inv.live, lastEditAt: iso(e.inv.last_edit_at), lastPublishedAt: iso(e.inv.last_published_at), languages: [e.inv.locale ?? "it", ...(e.inv.extra_locales ?? [])] } : null,
      saveTheDate: e.std ? { id: e.std.id, slug: e.std.slug, theme: themeName(e.std.theme), published: e.std.edit_count >= 1, views: stdViews, lastPublishedAt: iso(e.std.last_published_at), languages: [e.std.locale ?? "it", ...(e.std.extra_locales ?? [])] } : null,
      planner: e.pl ? { id: e.pl.id, title: e.pl.title, tasks: e.pl.tasks, tasksDone: e.pl.tasks_done, vendors: e.pl.vendors, guests: e.pl.guests, budgetCents: e.pl.budget_cents, linked: Boolean(e.pl.invitation_id) } : null,
      album: e.al ? { id: e.al.id, slug: e.al.slug, photos: e.al.photos, guests: e.al.guests, limit: e.al.photo_limit, open: e.al.uploads_open } : null,
      pending: e.pending.map((o) => ({ id: o.id, product: productOf(o), createdAt: iso(o.created_at), manual: o.manual })),
      orders: e.orders.map((o) => ({ id: o.id, createdAt: iso(o.created_at), product: o.product, source: o.manual ? "console" : o.source, amountCents: o.amount_cents, discountCodes: o.discount_codes ?? [], used: Boolean(o.invitation_id || o.planner_id || o.album_id) })),
      timeline: items.slice(0, 80),
      next: nextAction(e),
    };
  });

  // Campi CRM del cliente.
  app.patch<{ Params: { id: string } }>("/api/admin/users/:id/crm", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "Cliente non trovato" });
    const b = (req.body ?? {}) as { phone?: unknown; source?: unknown; notes?: unknown; tags?: unknown };
    const sets: string[] = [];
    const vals: unknown[] = [req.params.id];
    const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
    if (b.phone !== undefined) set("phone", cleanPhone(b.phone));
    if (b.source !== undefined) set("source", clean(b.source, 80));
    if (b.notes !== undefined) set("notes", String(b.notes ?? "").replace(/\r/g, "").slice(0, 4000));
    if (b.tags !== undefined) {
      if (!Array.isArray(b.tags)) return reply.code(400).send({ error: "Etichette non valide" });
      const seen = new Set<string>();
      const tags = b.tags.map((t) => clean(t, 30)).filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase())).slice(0, 20);
      set("tags", tags);
    }
    if (!sets.length) return reply.code(400).send({ error: "Niente da modificare" });
    const { rows } = await pool.query(`UPDATE users SET ${sets.join(", ")} WHERE id = $1 RETURNING id, phone, source, notes, tags`, vals);
    if (!rows[0]) return reply.code(404).send({ error: "Cliente non trovato" });
    return { ok: true, crm: rows[0] };
  });

  // Promemoria al cliente: attivare l'acquisto, attivare l'album, o il link per rientrare.
  app.post<{ Params: { key: string } }>("/api/admin/events/:key/remind", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const kind = String(((req.body ?? {}) as { kind?: unknown }).kind ?? "");
    if (kind !== "activate" && kind !== "album" && kind !== "access") return reply.code(400).send({ error: "Promemoria non valido" });
    const e = (await buildEvents()).find((x) => x.key === req.params.key);
    if (!e) return reply.code(404).send({ error: "Evento non trovato" });
    const lang = req.cookies.lang === "en" ? "en" : "it";
    const token = await createAccessToken(e.userId);
    const link = `${appUrl()}/accesso/${token}`;
    const msg = kind === "access"
      ? accessEmail({ to: e.customer.email, link, lang })
      : (() => {
          const tk = kind === "activate" ? "remind_activate" : "remind_album";
          const m = renderMail(tk, getMailTemplate(tk, lang), { link, title: e.title || (lang === "en" ? "your event" : "il tuo evento") }, lang);
          return { to: e.customer.email, subject: m.subject, html: m.html, text: m.text };
        })();
    try {
      await sendMail(msg, "other");
    } catch {
      return reply.code(502).send({ error: "Email non inviata" });
    }
    const by = (await currentUser(req))?.email ?? null;
    await pool.query("INSERT INTO events (type, invitation_id, user_id, detail) VALUES ($1, $2, $3, $4)", [`admin_remind_${kind}`, e.inv?.id ?? e.std?.id ?? null, e.userId, JSON.stringify({ by })]);
    return { ok: true };
  });

  // Esportazione dell'elenco filtrato (le chiavi arrivano dalla console, nell'ordine mostrato).
  app.post("/api/admin/events/export", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const b = (req.body ?? {}) as { format?: unknown; keys?: unknown; title?: unknown };
    const format = b.format === "pdf" ? "pdf" : b.format === "xlsx" ? "xlsx" : null;
    if (!format) return reply.code(400).send({ error: "Formato non valido" });
    const keys = Array.isArray(b.keys) ? b.keys.map(String).slice(0, 5000) : [];
    const all = new Map((await buildEvents()).map((e) => [e.key, e]));
    const list = keys.map((k) => all.get(k)).filter((e): e is CrmEvent => Boolean(e));
    const title = clean(b.title, 80) || "Eventi";
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === "xlsx") {
      const { header, rows } = exportRows(list);
      reply.header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      reply.header("Content-Disposition", `attachment; filename="eventi-${stamp}.xlsx"`);
      return reply.send(buildXlsx("Eventi", header, rows));
    }
    reply.header("Content-Type", "application/pdf");
    reply.header("Content-Disposition", `attachment; filename="eventi-${stamp}.pdf"`);
    return reply.send(await buildPdf(list, title));
  });

  // Panoramica: numeri del periodo, imbuto, cose da fare, prossimi eventi, chi è nell'editor adesso.
  app.get<{ Querystring: { days?: string } }>("/api/admin/dashboard", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const days = [7, 30, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const list = await buildEvents();
    const now = Date.now();
    const from = now - days * DAY;
    const prevFrom = from - days * DAY;
    const inRange = (d: string, a: number, b: number) => +new Date(d) >= a && +new Date(d) < b;
    const created = list.filter((e) => inRange(e.createdAt, from, now + DAY));
    const createdPrev = list.filter((e) => inRange(e.createdAt, prevFrom, from));
    const [pub, photos, ai, editing] = await Promise.all([
      pool.query("SELECT count(DISTINCT invitation_id)::int AS n, count(*)::int AS m FROM invitation_edits WHERE kind = 'publish' AND created_at > now() - ($1 || ' days')::interval", [String(days)]),
      pool.query("SELECT count(*)::int AS n, count(DISTINCT album_id)::int AS a FROM album_photos WHERE created_at > now() - ($1 || ' days')::interval", [String(days)]),
      pool.query("SELECT count(*)::int AS n FROM orders WHERE draft->>'product' = 'ai_credits' AND created_at > now() - ($1 || ' days')::interval", [String(days)]),
      pool.query(`SELECT i.id, i.config->'event'->>'title' AS title, u.id AS user_id, u.name, u.email, i.editor_seen_at
                  FROM invitations i JOIN users u ON u.id = i.user_id WHERE i.editor_seen_at > now() - interval '90 seconds' ORDER BY i.editor_seen_at DESC LIMIT 12`),
    ]);
    const pending = list.filter((e) => e.pending.length);
    const pendingOld = pending.filter((e) => e.pendingSince && now - +new Date(e.pendingSince) > 7 * DAY);
    const t = today();
    const plus = (n: number) => new Date(now + n * DAY).toISOString().slice(0, 10);
    const minus = (n: number) => new Date(now - n * DAY).toISOString().slice(0, 10);
    const soonNoAlbum = list.filter((e) => e.date && e.date >= t && e.date <= plus(30) && e.products.album !== "on");
    const doneWeek = list.filter((e) => e.date && e.date < t && e.date >= minus(7));
    const idle = list.filter((e) => e.inv && e.inv.edit_count === 0 && now - +new Date(e.inv.last_edit_at ?? e.inv.created_at) > 14 * DAY);
    const activated = created.filter((e) => e.inv || e.std || e.pl || e.al);
    const funnel = [
      { label: "Acquistati", n: created.length },
      { label: "Attivati", n: activated.length },
      { label: "Invito pubblicato", n: created.filter((e) => e.products.invitation === "on").length },
      { label: "Album attivato", n: created.filter((e) => e.products.album === "on").length },
    ];
    const todo: { kind: string; count: number; view?: string; tab?: string }[] = [];
    if (pendingOld.length) todo.push({ kind: "pending-old", count: pendingOld.length, view: "pending" });
    if (soonNoAlbum.length) todo.push({ kind: "soon-noalbum", count: soonNoAlbum.length, view: "soon-noalbum" });
    if (doneWeek.length) todo.push({ kind: "done-week", count: doneWeek.length, view: "done-week" });
    if (idle.length) todo.push({ kind: "idle", count: idle.length, view: "idle" });
    if (!getShopifyIds().plannerProductId) todo.push({ kind: "shopify-planner", count: 1, tab: "shopify" });
    const mail = getLastMailResult();
    if (mail && !mail.ok) todo.push({ kind: "mail-failed", count: 1, tab: "email" });
    const upcoming = list.filter((e) => e.date && e.date >= t).sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "")).slice(0, 8).map(rowOf);
    return {
      days,
      kpis: {
        newEvents: created.length, newEventsPrev: createdPrev.length,
        pending: pending.length, pendingOld: pendingOld.length,
        published: pub.rows[0].n, publishes: pub.rows[0].m, activated: activated.length,
        photos: photos.rows[0].n, photoAlbums: photos.rows[0].a,
        spentCents: created.reduce((s, e) => s + e.spentCents, 0),
      },
      funnel: [...funnel, { label: "Ricarica AI comprata", n: ai.rows[0].n }],
      todo, upcoming, editing: editing.rows,
    };
  });
}

function eventItem(type: string, at: Date): { at: string; cat: "email" | "admin" | "edit"; title: string; detail: string } {
  const map: Record<string, [string, "email" | "admin" | "edit"]> = {
    admin_remind_activate: ["Promemoria: attivare l'acquisto", "email"],
    admin_remind_album: ["Promemoria: attivare l'album", "email"],
    admin_remind_access: ["Link di accesso inviato", "email"],
    admin_grant: ["Acquisto assegnato dalla console", "admin"],
    admin_asset_override: ["File su misura caricato dalla console", "admin"],
    admin_reopen: ["Modifica riaperta dalla console", "admin"],
  };
  const [title, cat] = map[type] ?? [type.replace(/^admin_/, "Console: ").replace(/_/g, " "), type.startsWith("admin") ? "admin" : "edit"];
  return { at: new Date(at).toISOString(), cat, title, detail: "" };
}

// Numeri accanto alle voci del menu della console.
export function registerNavCounts(app: FastifyInstance, requireAdmin: Guard) {
  app.get("/api/admin/nav-counts", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const { rows } = await pool.query(`SELECT
        (SELECT count(*)::int FROM users) AS clienti,
        (SELECT count(*)::int FROM invitations WHERE tier IS DISTINCT FROM 'save_the_date') AS inviti,
        (SELECT count(*)::int FROM invitations WHERE tier = 'save_the_date') AS savethedate,
        (SELECT count(*)::int FROM planners) AS planner,
        (SELECT count(*)::int FROM albums) AS album,
        (SELECT count(*)::int FROM orders o WHERE o.source = 'shopify' AND o.status = 'paid' AND o.invitation_id IS NULL AND o.planner_id IS NULL AND o.album_id IS NULL
           AND COALESCE(o.draft->>'product', 'invitation') <> 'ai_credits') AS pending`);
    return rows[0];
  });
}
