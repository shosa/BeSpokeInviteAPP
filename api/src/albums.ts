import { createHash, randomBytes, randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isEventType } from "@inviteme/shared";
import { pool } from "./db";
import { MEDIA_DIR } from "./media";
import { appUrl } from "./mail";
import { buildAlbumPrint, isPrintLayout, PRINT_PAPERS, type Paper } from "./album-print";
import { zipStream, type ZipEntry } from "./zipWriter";
import type { SessionUser } from "./auth";

// Album fotografico (quarto prodotto). Il cliente lo attiva da un acquisto (da solo o incluso nell'Invito VIP), lo
// collega a un invito o a un planner oppure scrive i dati dell'evento, stampa i materiali con il QR. Gli ospiti aprono
// /f/<slug>, scrivono il nome e caricano le foto; il cliente le vede, le nasconde, le scarica in ZIP.
//
// Le foto arrivano già ridimensionate dal browser dell'ospite (JPEG, lato lungo 2560 px, più una miniatura da 480 px):
// il server non deve convertire nulla, controlla solo che siano JPEG veri e nei limiti. I metadati EXIF (posizione GPS
// compresa) non ci sono più, perché il browser ridisegna la foto.
//
// I file stanno nel volume dei media, in .albums/<album>/ (cartella con il punto: il server dei media non la espone e la
// pulizia dei file orfani non la vede). Tutto passa da storage* qui sotto: per spostarli su uno storage esterno (S3, R2)
// basta cambiare quelle funzioni.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG = /^[a-z2-9]{10}$/;
const HEX = /^#[0-9a-f]{6}$/i;
const COVER = /^cover-[0-9a-f]{16}\.jpg$/;
const ALBUM_DIR = path.join(MEDIA_DIR, ".albums");

export const ALBUM_LIMITS = {
  photoBytes: 12 * 1024 * 1024, // foto intera (già ridotta dal browser: di solito 0,5–2 MB)
  thumbBytes: 800 * 1024,
  defaultPhotoLimit: 50, // tetto di serie di un album nuovo (colonna albums.photo_limit, 0 = illimitato)
  photosPerGuest: 400,
  zipPart: 300, // foto per archivio ZIP
  noteChars: 280, // lunghezza massima di una dedica
  notesPerGuest: 100, // dediche per ospite e album
};
const ACCENTS = ["#b8893f", "#8e3445", "#56683f", "#2f4a6b", "#2a2119", "#a5694f"];

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Deps = {
  requireUser: (req: FastifyRequest, reply: FastifyReply) => Promise<SessionUser | null>;
  requireAdmin: (req: FastifyRequest, reply: FastifyReply) => Promise<boolean>;
};
// Testo cercato con LIKE: i caratteri speciali valgono come testo.
const likeEscape = (q: string) => q.replace(/[%_\\]/g, (c) => `\\${c}`);

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const validDate = (v: unknown): string | null => (typeof v === "string" && ISO_DATE.test(v) && !Number.isNaN(Date.parse(v + "T00:00:00")) ? v : null);
const hashKey = (k: string) => createHash("sha256").update(k).digest("hex");
const publicUrl = (slug: string) => `${appUrl()}/f/${slug}`;

// Indirizzo pubblico corto e non indovinabile (niente lettere che si confondono: l, o, 0, 1).
function newSlug(): string {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(10);
  return Array.from(bytes, (b) => abc[b % abc.length]).join("");
}

// ───────── storage ─────────
function storagePath(albumId: string, name: string) {
  return path.join(ALBUM_DIR, albumId, name);
}
async function storageSave(albumId: string, name: string, data: Buffer) {
  await fs.promises.mkdir(path.join(ALBUM_DIR, albumId), { recursive: true });
  await fs.promises.writeFile(storagePath(albumId, name), data);
}
async function storageRemove(albumId: string, names: string[]) {
  await Promise.all(names.map((n) => fs.promises.rm(storagePath(albumId, n), { force: true })));
}

// JPEG vero: firma iniziale e dimensioni lette dall'intestazione (segmento SOF).
function jpegSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const len = b.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

// Album del cliente (o qualunque album per un amministratore). L'album di un cliente di uno studio Pro lo vede anche
// la coppia a cui lo studio ha dato accesso all'invito.
async function ownedAlbum(id: string, user: SessionUser): Promise<Row | null> {
  if (!UUID.test(id)) return null;
  const { rows } = await pool.query(
    `SELECT a.*, to_char(a.event_date, 'YYYY-MM-DD') AS event_date_s FROM albums a WHERE a.id = $1 AND (a.user_id = $2 OR $3
       OR EXISTS (SELECT 1 FROM pro_access x WHERE x.client_id = a.pro_client_id AND x.user_id = $2 AND x.can_invite))`,
    [id, user.id, user.role === "admin"],
  );
  return rows[0] ?? null;
}

async function albumStats(id: string) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS photos, count(*) FILTER (WHERE hidden)::int AS hidden, count(DISTINCT guest_key)::int AS guests,
            COALESCE(sum(bytes), 0)::bigint AS bytes, max(created_at) AS last_upload
     FROM album_photos WHERE album_id = $1`,
    [id],
  );
  const r = rows[0];
  return { photos: r.photos as number, hidden: r.hidden as number, guests: r.guests as number, bytes: Number(r.bytes), lastUpload: r.last_upload as string | null };
}

async function linkInfo(a: Row) {
  const [inv, pl] = await Promise.all([
    a.invitation_id ? pool.query("SELECT id, config->'event'->>'title' AS title, slug, edit_count, tier FROM invitations WHERE id = $1", [a.invitation_id]) : null,
    a.planner_id ? pool.query("SELECT id, title FROM planners WHERE id = $1", [a.planner_id]) : null,
  ]);
  const i = inv?.rows[0];
  const p = pl?.rows[0];
  return {
    invitation: i ? { id: i.id as string, title: (i.title as string) || "", url: i.edit_count >= 1 ? `/${i.tier === "save_the_date" ? "s" : "i"}/${i.slug}` : null } : null,
    planner: p ? { id: p.id as string, title: (p.title as string) || "" } : null,
  };
}

function settingsOf(a: Row) {
  const s = (a.settings ?? {}) as Record<string, unknown>;
  return {
    welcome: typeof s.welcome === "string" ? s.welcome : "",
    accent: typeof s.accent === "string" && HEX.test(s.accent) ? s.accent : ACCENTS[0],
    printMessage: typeof s.printMessage === "string" ? s.printMessage : "",
    // Foto di copertina della pagina degli ospiti (file nella cartella dell'album), null se non c'è.
    cover: typeof s.cover === "string" && COVER.test(s.cover) ? `/api/album-covers/${a.id}/${s.cover}` : null,
    // "Mi piace" e dediche degli ospiti: accesi se gli sposi non li hanno spenti.
    reactions: s.reactions !== false,
  };
}

async function ownerPayload(a: Row) {
  const [stats, links] = await Promise.all([albumStats(a.id), linkInfo(a)]);
  return {
    id: a.id as string,
    slug: a.slug as string,
    url: publicUrl(a.slug),
    title: a.title as string,
    eventDate: (a.event_date_s as string | null) ?? null,
    venue: a.venue as string,
    eventType: a.event_type as string,
    uploadsOpen: a.uploads_open as boolean,
    guestGallery: a.guest_gallery as boolean,
    settings: settingsOf(a),
    stats,
    zipParts: Math.max(1, Math.ceil(stats.photos / ALBUM_LIMITS.zipPart)),
    limits: { photos: (a.photo_limit as number) || null }, // null = illimitato
    papers: PRINT_PAPERS,
    accents: ACCENTS,
    createdAt: a.created_at as string,
    ...links,
  };
}

// Dati dell'evento presi dall'invito o dal planner collegato. Si collegano solo invito e planner dello stesso
// proprietario e dello stesso cliente Pro (null: quelli personali, non di un cliente dello studio).
async function eventFrom(userId: string, isAdmin: boolean, invitationId: string | null, plannerId: string | null, proClientId: string | null = null) {
  if (invitationId) {
    const { rows } = await pool.query(
      "SELECT id, config->'event'->>'title' AS title, config->'event'->>'eventDate' AS date, COALESCE(NULLIF(config->'event'->>'venue', ''), config->'event'->>'address', '') AS venue, config->>'eventType' AS event_type FROM invitations WHERE id = $1 AND (user_id = $2 OR $3) AND pro_client_id IS NOT DISTINCT FROM $4::uuid",
      [invitationId, userId, isAdmin, proClientId],
    );
    const r = rows[0];
    if (!r) return null;
    return { title: text(r.title, 120), eventDate: validDate(r.date), venue: text(r.venue, 160), eventType: isEventType(r.event_type) ? r.event_type : "wedding" };
  }
  if (plannerId) {
    const { rows } = await pool.query(
      "SELECT id, title, to_char(event_date, 'YYYY-MM-DD') AS date, venue, COALESCE(event_type, 'wedding') AS event_type FROM planners WHERE id = $1 AND (user_id = $2 OR $3) AND pro_client_id IS NOT DISTINCT FROM $4::uuid",
      [plannerId, userId, isAdmin, proClientId],
    );
    const r = rows[0];
    if (!r) return null;
    return { title: text(r.title, 120), eventDate: validDate(r.date), venue: text(r.venue, 160), eventType: isEventType(r.event_type) ? r.event_type : "wedding" };
  }
  return null;
}

function dateLabel(iso: string | null, lang: "it" | "en") {
  if (!iso) return "";
  return new Date(iso + "T12:00:00").toLocaleDateString(lang === "en" ? "en-GB" : "it-IT", { day: "numeric", month: "long", year: "numeric" });
}
// Nome di file in ASCII (per ZIP e PDF scaricati): «Giulia & Matteo» → «giulia-matteo».
const fileSlug = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "album";
const safeName = (s: string) => s.normalize("NFKC").replace(/[\\/:*?"<>|\x00-\x1f]+/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "Ospite";

export function registerAlbumRoutes(app: FastifyInstance, { requireUser, requireAdmin }: Deps) {
  // ───────── console ─────────
  app.get<{ Querystring: { q?: string } }>("/api/admin/albums", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const q = text(req.query.q, 80);
    const { rows } = await pool.query(
      `SELECT a.id, a.slug, a.title, to_char(a.event_date, 'YYYY-MM-DD') AS event_date, a.photo_limit, a.uploads_open, a.guest_gallery, a.created_at,
              a.invitation_id, a.planner_id, u.id AS user_id, u.email, u.name,
              (SELECT count(*)::int FROM album_photos p WHERE p.album_id = a.id) AS photos,
              (SELECT count(DISTINCT guest_key)::int FROM album_photos p WHERE p.album_id = a.id) AS guests,
              (SELECT COALESCE(sum(bytes), 0)::bigint FROM album_photos p WHERE p.album_id = a.id) AS bytes,
              (SELECT max(created_at) FROM album_photos p WHERE p.album_id = a.id) AS last_upload,
              (a.pro_client_id IS NOT NULL OR EXISTS (SELECT 1 FROM pro_studios ps WHERE ps.user_id = a.user_id)) AS pro
       FROM albums a JOIN users u ON u.id = a.user_id
       ${q ? "WHERE a.title ILIKE $1 OR u.email ILIKE $1 OR u.name ILIKE $1 OR a.slug = $2 OR a.id::text = $2" : ""}
       ORDER BY a.created_at DESC LIMIT 500`,
      q ? [`%${likeEscape(q)}%`, q] : [],
    );
    return rows.map((r) => ({ ...r, bytes: Number(r.bytes), url: publicUrl(r.slug) }));
  });

  // Scheda dell'album per la console: tutto quello che serve a capirlo (cliente, evento, collegamenti, acquisto,
  // impostazioni, numeri). Le foto si leggono con /api/albums/:id/photos (aperta anche all'amministratore).
  app.get<{ Params: { id: string } }>("/api/admin/albums/:id", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "Album non trovato" });
    const { rows } = await pool.query(
      `SELECT a.*, to_char(a.event_date, 'YYYY-MM-DD') AS event_date_s, u.email, u.name FROM albums a JOIN users u ON u.id = a.user_id WHERE a.id = $1`,
      [req.params.id],
    );
    const a = rows[0];
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    const [stats, links, orders] = await Promise.all([
      albumStats(a.id),
      linkInfo(a),
      pool.query("SELECT id, source, amount_cents, created_at FROM orders WHERE album_id = $1 OR (id = $2 AND $2 IS NOT NULL) ORDER BY created_at", [a.id, a.order_ref ?? null]),
    ]);
    return {
      id: a.id, slug: a.slug, url: publicUrl(a.slug), title: a.title, eventDate: a.event_date_s ?? null, venue: a.venue, eventType: a.event_type,
      uploadsOpen: a.uploads_open, guestGallery: a.guest_gallery, photoLimit: a.photo_limit, settings: settingsOf(a), createdAt: a.created_at,
      user: { id: a.user_id, email: a.email, name: a.name },
      stats, ...links,
      orders: orders.rows.map((o) => ({ id: o.id, source: o.source, amountCents: o.amount_cents, createdAt: o.created_at })),
    };
  });

  // Elimina l'album con tutte le foto (righe e file). Serve il link dell'album (slug) come conferma.
  // purchase=keep (di serie): l'acquisto resta e torna «da attivare» nell'account del cliente.
  // purchase=remove: si cancella anche l'acquisto dell'album (solo righe d'ordine dell'album, mai un invito o un planner).
  app.delete<{ Params: { id: string }; Querystring: { confirm?: string; purchase?: string } }>("/api/admin/albums/:id", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "Album non trovato" });
    const { rows } = await pool.query("SELECT id, slug FROM albums WHERE id = $1", [req.params.id]);
    const a = rows[0];
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    if (req.query.confirm !== a.slug) return reply.code(400).send({ error: "Per confermare scrivi il codice dell'album" });
    const client = await pool.connect();
    let photos = 0;
    let removedOrders = 0;
    try {
      await client.query("BEGIN");
      if (req.query.purchase === "remove") {
        const r = await client.query(
          `DELETE FROM orders WHERE album_id = $1 AND COALESCE(draft->>'product', '') = 'album' AND invitation_id IS NULL AND planner_id IS NULL`,
          [a.id],
        );
        removedOrders = r.rowCount ?? 0;
      }
      photos = (await client.query("SELECT count(*)::int AS n FROM album_photos WHERE album_id = $1", [a.id])).rows[0].n;
      await client.query("DELETE FROM albums WHERE id = $1", [a.id]); // le foto vanno via in cascata, l'ordine resta senza album
      await client.query("INSERT INTO events (type, invitation_id) VALUES ('admin_delete_album', NULL)");
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
    await removeAlbumFiles(a.id);
    return { ok: true, photos, removedOrders };
  });

  // Tetto di foto di un album: un numero (1–100000) oppure 0 = illimitato. E apertura del caricamento.
  app.patch<{ Params: { id: string } }>("/api/admin/albums/:id", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "Album non trovato" });
    const b = (req.body ?? {}) as { photoLimit?: unknown; uploadsOpen?: unknown };
    const set: string[] = [];
    const vals: unknown[] = [req.params.id];
    if (b.photoLimit !== undefined) {
      const n = Number(b.photoLimit);
      if (!Number.isInteger(n) || n < 0 || n > 100000) return reply.code(400).send({ error: "Tetto non valido (0 = illimitato)" });
      vals.push(n);
      set.push(`photo_limit = $${vals.length}`);
    }
    if (typeof b.uploadsOpen === "boolean") {
      vals.push(b.uploadsOpen);
      set.push(`uploads_open = $${vals.length}`);
    }
    if (!set.length) return reply.code(400).send({ error: "Niente da modificare" });
    const { rows } = await pool.query(`UPDATE albums SET ${set.join(", ")} WHERE id = $1 RETURNING photo_limit, uploads_open`, vals)
    if (!rows[0]) return reply.code(404).send({ error: "Album non trovato" });
    return { ok: true, photoLimit: rows[0].photo_limit, uploadsOpen: rows[0].uploads_open };
  });

  // ───────── attivazione ─────────
  app.post("/api/albums/claim", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const orderId = typeof b.orderId === "string" ? b.orderId : "";
    // Album di un cliente di uno studio Pro (compreso nel credito invito): si collega da solo all'invito del cliente,
    // o al suo planner, o prende i dati del cliente.
    const { rows: pro } = await pool.query(
      `SELECT o.pro_client_id, c.name, to_char(c.event_date, 'YYYY-MM-DD') AS event_date, c.venue, c.event_type,
              (SELECT i.id FROM invitations i WHERE i.pro_client_id = c.id AND i.tier IS DISTINCT FROM 'save_the_date' ORDER BY i.created_at LIMIT 1) AS inv,
              (SELECT p.id FROM planners p WHERE p.pro_client_id = c.id ORDER BY p.created_at LIMIT 1) AS pl
       FROM orders o JOIN pro_clients c ON c.id = o.pro_client_id WHERE o.id = $1 AND o.user_id = $2`,
      [orderId, user.id],
    );
    const proClient = pro[0] ?? null;
    const invitationId = proClient ? proClient.inv ?? null : typeof b.invitationId === "string" && UUID.test(b.invitationId) ? b.invitationId : null;
    const plannerId = proClient ? (invitationId ? null : proClient.pl ?? null) : !invitationId && typeof b.plannerId === "string" && UUID.test(b.plannerId) ? b.plannerId : null;
    let event = await eventFrom(user.id, false, invitationId, plannerId, proClient?.pro_client_id ?? null);
    if (!event && proClient) event = { title: text(proClient.name, 120) || "Album", eventDate: validDate(proClient.event_date), venue: text(proClient.venue, 160), eventType: isEventType(proClient.event_type) ? proClient.event_type : "wedding" };
    if ((invitationId || plannerId) && !event) return reply.code(404).send({ error: invitationId ? "Invito non trovato" : "Planner non trovato" });
    if (!event) {
      const title = text(b.title, 120);
      if (!title) return reply.code(400).send({ error: "Scrivete il nome dell'evento" });
      if (b.eventDate && !validDate(b.eventDate)) return reply.code(400).send({ error: "Inserite una data valida" });
      event = { title, eventDate: validDate(b.eventDate), venue: text(b.venue, 160), eventType: isEventType(b.eventType) ? b.eventType : "wedding" };
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        "SELECT id FROM orders WHERE id = $1 AND user_id = $2 AND status = 'paid' AND album_id IS NULL AND draft->>'product' = 'album' FOR UPDATE",
        [orderId, user.id],
      );
      if (!rows[0]) {
        await client.query("ROLLBACK");
        return reply.code(404).send({ error: "Acquisto non trovato o già attivato" });
      }
      const id = randomUUID();
      let slug = newSlug();
      for (let i = 0; i < 5 && (await client.query("SELECT 1 FROM albums WHERE slug = $1", [slug])).rows[0]; i++) slug = newSlug();
      await client.query(
        `INSERT INTO albums (id, user_id, slug, invitation_id, planner_id, title, event_date, venue, event_type, order_ref, photo_limit, pro_client_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [id, user.id, slug, invitationId, plannerId, event.title, event.eventDate, event.venue, event.eventType, orderId, ALBUM_LIMITS.defaultPhotoLimit, proClient?.pro_client_id ?? null],
      );
      await client.query("UPDATE orders SET album_id = $1 WHERE id = $2", [id, orderId]);
      await client.query("COMMIT");
      return reply.code(201).send({ albumId: id });
    } catch (e) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  });

  // Album del cliente, per l'area personale.
  app.get("/api/account/albums", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { rows } = await pool.query(
      `SELECT a.id, a.slug, a.title, to_char(a.event_date, 'YYYY-MM-DD') AS event_date, a.uploads_open, a.created_at,
              (SELECT count(*)::int FROM album_photos p WHERE p.album_id = a.id) AS photos,
              (SELECT count(DISTINCT guest_key)::int FROM album_photos p WHERE p.album_id = a.id) AS guests,
              (SELECT p.id FROM album_photos p WHERE p.album_id = a.id AND NOT p.hidden ORDER BY p.created_at DESC LIMIT 1) AS cover
       FROM albums a WHERE (a.user_id = $1 AND a.pro_client_id IS NULL)
          OR EXISTS (SELECT 1 FROM pro_access x WHERE x.client_id = a.pro_client_id AND x.user_id = $1 AND x.can_invite)
       ORDER BY a.created_at DESC`,
      [user.id],
    );
    return rows.map((r) => ({
      id: r.id, slug: r.slug, url: publicUrl(r.slug), title: r.title, eventDate: r.event_date, uploadsOpen: r.uploads_open, createdAt: r.created_at,
      photos: r.photos, guests: r.guests, cover: r.cover ? `/api/album-files/${r.cover}_t.jpg` : null,
    }));
  });

  // ───────── cruscotto del cliente ─────────
  app.get<{ Params: { id: string } }>("/api/albums/:id", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const a = await ownedAlbum(req.params.id, user);
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    // Inviti e planner del proprietario, per collegare l'album.
    const [inv, pl] = await Promise.all([
      pool.query("SELECT id, config->'event'->>'title' AS title FROM invitations WHERE user_id = $1 AND status = 'paid' AND pro_client_id IS NOT DISTINCT FROM $2::uuid ORDER BY created_at DESC", [a.user_id, a.pro_client_id ?? null]),
      pool.query("SELECT id, title FROM planners WHERE user_id = $1 AND pro_client_id IS NOT DISTINCT FROM $2::uuid ORDER BY created_at DESC", [a.user_id, a.pro_client_id ?? null]),
    ]);
    return {
      ...(await ownerPayload(a)),
      linkable: {
        invitations: inv.rows.map((r) => ({ id: r.id, title: r.title || "" })),
        planners: pl.rows.map((r) => ({ id: r.id, title: r.title || "" })),
      },
    };
  });

  app.put<{ Params: { id: string } }>("/api/albums/:id", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const a = await ownedAlbum(req.params.id, user);
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    const b = (req.body ?? {}) as Record<string, unknown>;
    const set: Record<string, unknown> = {};
    if (b.title !== undefined) {
      const t = text(b.title, 120);
      if (!t) return reply.code(400).send({ error: "Il nome dell'evento non può essere vuoto" });
      set.title = t;
    }
    if (b.eventDate !== undefined) {
      if (b.eventDate !== null && b.eventDate !== "" && !validDate(b.eventDate)) return reply.code(400).send({ error: "Data non valida" });
      set.event_date = validDate(b.eventDate);
    }
    if (b.venue !== undefined) set.venue = text(b.venue, 160);
    if (b.eventType !== undefined && isEventType(b.eventType)) set.event_type = b.eventType;
    if (typeof b.uploadsOpen === "boolean") set.uploads_open = b.uploadsOpen;
    if (typeof b.guestGallery === "boolean") set.guest_gallery = b.guestGallery;
    // Collegamento: a un invito, a un planner o a nessuno. Con sync, i dati dell'evento si copiano da lì.
    if (b.link !== undefined) {
      const l = (b.link ?? {}) as Record<string, unknown>;
      const invitationId = typeof l.invitationId === "string" && UUID.test(l.invitationId) ? l.invitationId : null;
      const plannerId = !invitationId && typeof l.plannerId === "string" && UUID.test(l.plannerId) ? l.plannerId : null;
      const ev = await eventFrom(a.user_id, false, invitationId, plannerId, a.pro_client_id ?? null);
      if ((invitationId || plannerId) && !ev) return reply.code(404).send({ error: "Elemento da collegare non trovato" });
      set.invitation_id = invitationId;
      set.planner_id = plannerId;
      if (ev && b.sync !== false) {
        if (ev.title) set.title = ev.title;
        set.event_date = ev.eventDate;
        set.venue = ev.venue;
        set.event_type = ev.eventType;
      }
    }
    const s = { ...(a.settings ?? {}) } as Record<string, unknown>;
    let settingsChanged = false;
    if (b.welcome !== undefined) { s.welcome = text(b.welcome, 400); settingsChanged = true; }
    if (b.printMessage !== undefined) { s.printMessage = text(b.printMessage, 140); settingsChanged = true; }
    if (b.accent !== undefined && typeof b.accent === "string" && HEX.test(b.accent)) { s.accent = b.accent.toLowerCase(); settingsChanged = true; }
    if (typeof b.reactions === "boolean") { s.reactions = b.reactions; settingsChanged = true; }
    if (settingsChanged) set.settings = JSON.stringify(s);
    const keys = Object.keys(set);
    if (keys.length) {
      await pool.query(`UPDATE albums SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`, [a.id, ...keys.map((k) => set[k])]);
    }
    const fresh = await ownedAlbum(a.id, user);
    return ownerPayload(fresh!);
  });

  // Foto di copertina della pagina degli ospiti: JPEG già ridotto dal browser (campo «photo»). Sostituisce la precedente.
  app.post<{ Params: { id: string } }>("/api/albums/:id/cover", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const a = await ownedAlbum(req.params.id, user);
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    let photo: Buffer | null = null;
    try {
      const file = await req.file({ limits: { fileSize: ALBUM_LIMITS.photoBytes, files: 1 } });
      if (file) {
        photo = await file.toBuffer();
        if (file.file.truncated) return reply.code(413).send({ error: "Foto troppo grande" });
      }
    } catch (e) {
      if ((e as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") return reply.code(413).send({ error: "Foto troppo grande" });
      throw e;
    }
    if (!photo || !jpegSize(photo)) return reply.code(415).send({ error: "Formato non supportato: carica una foto" });
    const name = `cover-${randomBytes(8).toString("hex")}.jpg`;
    await storageSave(a.id, name, photo);
    const old = (a.settings ?? {}).cover;
    await pool.query("UPDATE albums SET settings = settings || jsonb_build_object('cover', $2::text) WHERE id = $1", [a.id, name]);
    if (typeof old === "string" && COVER.test(old)) await storageRemove(a.id, [old]);
    return { cover: `/api/album-covers/${a.id}/${name}` };
  });

  app.delete<{ Params: { id: string } }>("/api/albums/:id/cover", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const a = await ownedAlbum(req.params.id, user);
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    const old = (a.settings ?? {}).cover;
    await pool.query("UPDATE albums SET settings = settings - 'cover' WHERE id = $1", [a.id]);
    if (typeof old === "string" && COVER.test(old)) await storageRemove(a.id, [old]);
    return { ok: true };
  });

  app.get<{ Params: { album: string; name: string } }>("/api/album-covers/:album/:name", async (req, reply) => {
    if (!UUID.test(req.params.album) || !COVER.test(req.params.name)) return reply.code(404).send({ error: "File non trovato" });
    const file = storagePath(req.params.album, req.params.name);
    if (!fs.existsSync(file)) return reply.code(404).send({ error: "File non trovato" });
    return reply.type("image/jpeg").header("Cache-Control", "public, max-age=31536000, immutable").header("X-Content-Type-Options", "nosniff").send(fs.createReadStream(file));
  });

  // Foto (anche quelle nascoste), le più recenti prima; filtro per ospite. Alla prima pagina anche l'elenco degli ospiti.
  app.get<{ Params: { id: string }; Querystring: { offset?: string; guest?: string } }>("/api/albums/:id/photos", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const a = await ownedAlbum(req.params.id, user);
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    const offset = Math.max(0, Math.min(100000, Number(req.query.offset) || 0));
    const guest = typeof req.query.guest === "string" && /^[0-9a-f]{64}$/.test(req.query.guest) ? req.query.guest : null;
    const LIMIT = 60;
    const { rows } = await pool.query(
      `SELECT p.id, p.guest_name, p.guest_key, p.width, p.height, p.bytes, p.hidden, p.created_at,
              (SELECT count(*) FROM album_likes l WHERE l.photo_id = p.id)::int AS likes,
              (SELECT count(*) FROM album_notes n WHERE n.photo_id = p.id)::int AS notes
       FROM album_photos p WHERE p.album_id = $1 ${guest ? "AND p.guest_key = $4" : ""} ORDER BY p.created_at DESC, p.id LIMIT $2 OFFSET $3`,
      guest ? [a.id, LIMIT + 1, offset, guest] : [a.id, LIMIT + 1, offset],
    );
    const guests = offset === 0
      ? (await pool.query(
          `SELECT guest_key, (array_agg(guest_name ORDER BY created_at DESC))[1] AS name, count(*)::int AS photos, max(created_at) AS last
           FROM album_photos WHERE album_id = $1 GROUP BY guest_key ORDER BY max(created_at) DESC`,
          [a.id],
        )).rows.map((g) => ({ key: g.guest_key, name: g.name, photos: g.photos, last: g.last }))
      : undefined;
    return {
      photos: rows.slice(0, LIMIT).map((r) => ({
        id: r.id, guestName: r.guest_name, guestKey: r.guest_key, width: r.width, height: r.height, bytes: r.bytes, hidden: r.hidden, createdAt: r.created_at,
        likes: r.likes, notes: r.notes,
        url: `/api/album-files/${r.id}.jpg`, thumb: `/api/album-files/${r.id}_t.jpg`,
      })),
      hasMore: rows.length > LIMIT,
      guests,
    };
  });

  // Regia degli sposi: totali, novità (caricamenti recenti raggruppati per ospite), le più amate, chi ha scattato di
  // più, le ultime dediche.
  app.get<{ Params: { id: string } }>("/api/albums/:id/activity", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const a = await ownedAlbum(req.params.id, user);
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    const [tot, recent, top, lead, notes] = await Promise.all([
      pool.query(`SELECT (SELECT count(*) FROM album_likes l JOIN album_photos p ON p.id = l.photo_id WHERE p.album_id = $1)::int AS likes,
                         (SELECT count(*) FROM album_notes WHERE album_id = $1)::int AS notes`, [a.id]),
      pool.query("SELECT id, guest_key, guest_name, created_at FROM album_photos WHERE album_id = $1 ORDER BY created_at DESC, id LIMIT 200", [a.id]),
      pool.query(`SELECT p.id, p.guest_name, p.hidden, count(l.*)::int AS likes FROM album_photos p JOIN album_likes l ON l.photo_id = p.id
                   WHERE p.album_id = $1 GROUP BY p.id ORDER BY likes DESC, max(l.created_at) DESC LIMIT 3`, [a.id]),
      pool.query(`SELECT (array_agg(guest_name ORDER BY created_at DESC))[1] AS name, count(*)::int AS photos FROM album_photos
                   WHERE album_id = $1 GROUP BY guest_key ORDER BY photos DESC, max(created_at) DESC LIMIT 5`, [a.id]),
      pool.query(`SELECT n.id, n.photo_id, n.guest_name, n.body, n.created_at FROM album_notes n WHERE n.album_id = $1 ORDER BY n.created_at DESC LIMIT 5`, [a.id]),
    ]);
    // Novità: caricamenti consecutivi dello stesso ospite (a meno di un'ora l'uno dall'altro) diventano una riga.
    const groups: { name: string; count: number; last: string; photos: string[] }[] = [];
    let cur: { key: string; at: number } | null = null;
    for (const r of recent.rows) {
      const at = new Date(r.created_at).getTime();
      const g = groups[groups.length - 1];
      if (cur && g && cur.key === r.guest_key && cur.at - at < 3600_000) { g.count++; if (g.photos.length < 3) g.photos.push(r.id); }
      else { if (groups.length >= 6) break; groups.push({ name: r.guest_name, count: 1, last: r.created_at, photos: [r.id] }); }
      cur = { key: r.guest_key, at };
    }
    const thumb = (id: string) => `/api/album-files/${id}_t.jpg`;
    return {
      likes: tot.rows[0].likes as number,
      notes: tot.rows[0].notes as number,
      recent: groups.map((g) => ({ name: g.name, count: g.count, last: g.last, thumbs: g.photos.map(thumb) })),
      top: top.rows.map((r) => ({ id: r.id, guestName: r.guest_name, likes: r.likes, hidden: r.hidden, thumb: thumb(r.id) })),
      leaders: lead.rows.map((r) => ({ name: r.name, photos: r.photos })),
      latestNotes: notes.rows.map((r) => ({ id: r.id, photoId: r.photo_id, name: r.guest_name, body: r.body, createdAt: r.created_at, thumb: thumb(r.photo_id) })),
    };
  });

  // Dediche di una foto (per gli sposi) e loro eliminazione.
  app.get<{ Params: { id: string; pid: string } }>("/api/albums/:id/photos/:pid/notes", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const a = await ownedAlbum(req.params.id, user);
    if (!a || !UUID.test(req.params.pid)) return reply.code(404).send({ error: "Foto non trovata" });
    const { rows } = await pool.query("SELECT id, guest_name, body, created_at FROM album_notes WHERE album_id = $1 AND photo_id = $2 ORDER BY created_at", [a.id, req.params.pid]);
    return { notes: rows.map((r) => ({ id: r.id, name: r.guest_name, body: r.body, createdAt: r.created_at })) };
  });
  app.delete<{ Params: { id: string; nid: string } }>("/api/albums/:id/notes/:nid", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const a = await ownedAlbum(req.params.id, user);
    if (!a || !UUID.test(req.params.nid)) return reply.code(404).send({ error: "Dedica non trovata" });
    const { rowCount } = await pool.query("DELETE FROM album_notes WHERE id = $1 AND album_id = $2", [req.params.nid, a.id]);
    if (!rowCount) return reply.code(404).send({ error: "Dedica non trovata" });
    return { ok: true };
  });

  app.patch<{ Params: { id: string; pid: string } }>("/api/albums/:id/photos/:pid", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const a = await ownedAlbum(req.params.id, user);
    if (!a || !UUID.test(req.params.pid)) return reply.code(404).send({ error: "Foto non trovata" });
    const hidden = (req.body as { hidden?: unknown } | null)?.hidden;
    if (typeof hidden !== "boolean") return reply.code(400).send({ error: "Valore non valido" });
    const { rowCount } = await pool.query("UPDATE album_photos SET hidden = $3 WHERE id = $2 AND album_id = $1", [a.id, req.params.pid, hidden]);
    if (!rowCount) return reply.code(404).send({ error: "Foto non trovata" });
    return { ok: true };
  });

  // Eliminazione definitiva (una o più foto): righe e file.
  app.post<{ Params: { id: string } }>("/api/albums/:id/photos/delete", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const a = await ownedAlbum(req.params.id, user);
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    const ids = ((req.body as { ids?: unknown } | null)?.ids);
    const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string" && UUID.test(x)).slice(0, 500) : [];
    if (!list.length) return reply.code(400).send({ error: "Nessuna foto scelta" });
    const { rows } = await pool.query("DELETE FROM album_photos WHERE album_id = $1 AND id = ANY($2::uuid[]) RETURNING file, thumb", [a.id, list]);
    await storageRemove(a.id, rows.flatMap((r) => [r.file, r.thumb]));
    return { deleted: rows.length };
  });

  // Tutte le foto in ZIP, in parti da 300 (ordine di caricamento), una cartella per ospite.
  app.get<{ Params: { id: string }; Querystring: { part?: string } }>("/api/albums/:id/download", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const a = await ownedAlbum(req.params.id, user);
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    const part = Math.max(1, Math.min(1000, Number(req.query.part) || 1));
    const { rows } = await pool.query(
      "SELECT id, guest_name, file, created_at FROM album_photos WHERE album_id = $1 ORDER BY created_at, id LIMIT $2 OFFSET $3",
      [a.id, ALBUM_LIMITS.zipPart, (part - 1) * ALBUM_LIMITS.zipPart],
    );
    if (!rows.length) return reply.code(404).send({ error: "Nessuna foto da scaricare" });
    const counters = new Map<string, number>();
    const entries: ZipEntry[] = rows.map((r) => {
      const folder = safeName(r.guest_name);
      const n = (counters.get(folder) ?? 0) + 1;
      counters.set(folder, n);
      const d = new Date(r.created_at);
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
      return { name: `${folder}/${stamp}-${String(n).padStart(3, "0")}.jpg`, path: storagePath(a.id, r.file), date: d };
    });
    // Le dediche degli ospiti, in un file di testo nella prima parte.
    if (part === 1) {
      const { rows: notes } = await pool.query(
        `SELECT n.guest_name, n.body, n.created_at, p.guest_name AS photo_by FROM album_notes n JOIN album_photos p ON p.id = n.photo_id
         WHERE n.album_id = $1 ORDER BY n.created_at`, [a.id]);
      if (notes.length) {
        const fmt = (d: Date) => d.toLocaleString("it-IT", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" });
        const body = notes.map((n) => `${n.body}\n— ${n.guest_name}, ${fmt(new Date(n.created_at))} (foto di ${n.photo_by})`).join("\n\n");
        entries.unshift({ name: "Dediche.txt", data: Buffer.from(`Dediche degli ospiti\n\n${body}\n`, "utf8"), date: new Date() });
      }
    }
    const base = fileSlug(a.title || "album");
    const parts = Math.ceil((await albumStats(a.id)).photos / ALBUM_LIMITS.zipPart);
    const fileName = `${base}-foto${parts > 1 ? `-parte-${part}` : ""}.zip`;
    reply.header("Content-Type", "application/zip").header("Content-Disposition", `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`).header("Cache-Control", "no-store");
    return reply.send(zipStream(entries));
  });

  // QR della pagina pubblica, vettoriale (per chi vuole impaginarlo da sé).
  app.get<{ Params: { id: string } }>("/api/albums/:id/qr.svg", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const a = await ownedAlbum(req.params.id, user);
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    const QRCode = (await import("qrcode")).default;
    const svg = await QRCode.toString(publicUrl(a.slug), { type: "svg", errorCorrectionLevel: "M", margin: 2, color: { dark: "#111111", light: "#ffffff" } });
    return reply.type("image/svg+xml").header("Content-Disposition", `attachment; filename="qr-album-${a.slug}.svg"`).send(svg);
  });

  // Materiali da stampare in PDF.
  app.get<{ Params: { id: string }; Querystring: Record<string, string> }>("/api/albums/:id/print.pdf", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const a = await ownedAlbum(req.params.id, user);
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    const q = req.query;
    const layout = isPrintLayout(q.layout) ? q.layout : "flyer";
    const paper = (["A3", "A4", "A5", "A6"].includes(q.paper) ? q.paper : "A4") as Paper;
    const lang = q.lang === "en" ? "en" : "it";
    const s = settingsOf(a);
    const accent = typeof q.accent === "string" && HEX.test(q.accent) ? q.accent : s.accent;
    const pdf = await buildAlbumPrint({
      layout, paper, lang, accent,
      url: publicUrl(a.slug),
      title: a.title || "Album",
      date: dateLabel(a.event_date_s ?? null, lang),
      venue: a.venue ?? "",
      message: typeof q.message === "string" ? text(q.message, 140) : s.printMessage,
    });
    const name = `${fileSlug(a.title || "album")}-${layout}-${paper}.pdf`;
    return reply.type("application/pdf").header("Content-Disposition", `${q.download === "1" ? "attachment" : "inline"}; filename="${name}"`).header("Cache-Control", "no-store").send(pdf);
  });

  // ───────── pagina pubblica (ospiti) ─────────
  async function publicAlbum(slug: string): Promise<Row | null> {
    if (!SLUG.test(slug)) return null;
    const { rows } = await pool.query("SELECT a.*, to_char(a.event_date, 'YYYY-MM-DD') AS event_date_s FROM albums a WHERE a.slug = $1", [slug]);
    return rows[0] ?? null;
  }

  app.get<{ Params: { slug: string } }>("/api/public/albums/:slug", async (req, reply) => {
    const a = await publicAlbum(req.params.slug);
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    const s = settingsOf(a);
    const { rows } = await pool.query("SELECT count(*) FILTER (WHERE NOT hidden)::int AS photos, count(DISTINCT guest_key)::int AS guests FROM album_photos WHERE album_id = $1", [a.id]);
    return {
      title: a.title, eventDate: a.event_date_s, venue: a.venue, eventType: a.event_type, welcome: s.welcome, accent: s.accent, cover: s.cover,
      uploadsOpen: a.uploads_open, guestGallery: a.guest_gallery, photos: rows[0].photos, guests: rows[0].guests,
      // Mi piace e dediche solo dove gli ospiti vedono le foto degli altri.
      reactions: s.reactions && a.guest_gallery,
      limits: { photoBytes: ALBUM_LIMITS.photoBytes, perGuest: ALBUM_LIMITS.photosPerGuest },
      // Posti rimasti nell'album (null = illimitato): la pagina avvisa prima di caricare.
      remaining: (a.photo_limit as number) > 0 ? Math.max(0, (a.photo_limit as number) - (await pool.query("SELECT count(*)::int AS n FROM album_photos WHERE album_id = $1", [a.id])).rows[0].n) : null,
    };
  });

  // Caricamento di una foto: campi «name» e «key» (chiave segreta dell'ospite, generata dal suo browser), file «photo» e «thumb».
  app.post<{ Params: { slug: string } }>("/api/public/albums/:slug/photos", async (req, reply) => {
    const a = await publicAlbum(req.params.slug);
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    if (!a.uploads_open) return reply.code(403).send({ error: "Il caricamento delle foto è chiuso" });
    let name = "";
    let key = "";
    let photo: Buffer | null = null;
    let thumb: Buffer | null = null;
    try {
      for await (const part of req.parts({ limits: { files: 2, fileSize: ALBUM_LIMITS.photoBytes, fields: 4, fieldSize: 400 } })) {
        if (part.type === "file") {
          const buf = await part.toBuffer();
          if (part.file.truncated) return reply.code(413).send({ error: "Foto troppo grande" });
          if (part.fieldname === "photo") photo = buf;
          else if (part.fieldname === "thumb") thumb = buf;
        } else if (part.fieldname === "name") name = text(part.value, 60);
        else if (part.fieldname === "key") key = typeof part.value === "string" ? part.value : "";
      }
    } catch (e) {
      if ((e as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") return reply.code(413).send({ error: "Foto troppo grande" });
      throw e;
    }
    if (!name) return reply.code(400).send({ error: "Scrivi il tuo nome" });
    if (!/^[0-9a-f]{32,64}$/.test(key)) return reply.code(400).send({ error: "Chiave non valida: ricarica la pagina" });
    if (!photo || !thumb) return reply.code(400).send({ error: "Foto mancante" });
    if (thumb.length > ALBUM_LIMITS.thumbBytes) return reply.code(413).send({ error: "Anteprima troppo grande" });
    const size = jpegSize(photo);
    if (!size || !jpegSize(thumb) || size.width < 16 || size.height < 16) return reply.code(415).send({ error: "Formato non supportato: carica una foto" });
    const guestKey = hashKey(key);
    const { rows: c } = await pool.query(
      "SELECT count(*)::int AS total, count(*) FILTER (WHERE guest_key = $2)::int AS mine FROM album_photos WHERE album_id = $1",
      [a.id, guestKey],
    );
    const cap = a.photo_limit as number;
    if (cap > 0 && c[0].total >= cap) return reply.code(409).send({ error: "L'album ha raggiunto il numero massimo di foto", full: true });
    if (c[0].mine >= ALBUM_LIMITS.photosPerGuest) return reply.code(409).send({ error: `Hai già caricato ${ALBUM_LIMITS.photosPerGuest} foto` });
    const id = randomUUID();
    await storageSave(a.id, `${id}.jpg`, photo);
    await storageSave(a.id, `${id}_t.jpg`, thumb);
    try {
      await pool.query(
        "INSERT INTO album_photos (id, album_id, guest_name, guest_key, file, thumb, width, height, bytes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        [id, a.id, name, guestKey, `${id}.jpg`, `${id}_t.jpg`, size.width, size.height, photo.length + thumb.length],
      );
    } catch (e) {
      await storageRemove(a.id, [`${id}.jpg`, `${id}_t.jpg`]);
      throw e;
    }
    return reply.code(201).send({ id, thumb: `/api/album-files/${id}_t.jpg`, url: `/api/album-files/${id}.jpg` });
  });

  // Foto visibili agli ospiti: tutte (se il cliente lo permette) oppure solo le proprie.
  app.get<{ Params: { slug: string }; Querystring: { offset?: string; key?: string; mine?: string; sort?: string } }>("/api/public/albums/:slug/photos", async (req, reply) => {
    const a = await publicAlbum(req.params.slug);
    if (!a) return reply.code(404).send({ error: "Album non trovato" });
    const key = typeof req.query.key === "string" && /^[0-9a-f]{32,64}$/.test(req.query.key) ? hashKey(req.query.key) : null;
    const mine = req.query.mine === "1" || !a.guest_gallery;
    if (mine && !key) return { photos: [], hasMore: false };
    const offset = Math.max(0, Math.min(100000, Number(req.query.offset) || 0));
    const LIMIT = 48;
    // sort=top: le più amate (solo foto con almeno un mi piace).
    const top = req.query.sort === "top" && !mine;
    const { rows } = await pool.query(
      `SELECT p.id, p.guest_name, p.guest_key, p.width, p.height, p.created_at,
              (SELECT count(*) FROM album_likes l WHERE l.photo_id = p.id)::int AS likes,
              (SELECT count(*) FROM album_notes n WHERE n.photo_id = p.id)::int AS notes,
              EXISTS (SELECT 1 FROM album_likes l WHERE l.photo_id = p.id AND l.guest_key = $4) AS liked
       FROM album_photos p
       WHERE p.album_id = $1 AND NOT p.hidden ${mine ? "AND p.guest_key = $4" : ""} ${top ? "AND EXISTS (SELECT 1 FROM album_likes l WHERE l.photo_id = p.id)" : ""}
       ORDER BY ${top ? "likes DESC," : ""} p.created_at DESC, p.id LIMIT $2 OFFSET $3`,
      [a.id, LIMIT + 1, offset, key ?? ""],
    );
    return {
      photos: rows.slice(0, LIMIT).map((r) => ({
        id: r.id, guestName: r.guest_name, mine: key !== null && r.guest_key === key, width: r.width, height: r.height, createdAt: r.created_at,
        likes: r.likes, notes: r.notes, liked: r.liked,
        url: `/api/album-files/${r.id}.jpg`, thumb: `/api/album-files/${r.id}_t.jpg`,
      })),
      hasMore: rows.length > LIMIT,
    };
  });

  // L'ospite toglie una sua foto (riconosciuto dalla chiave del suo browser).
  app.delete<{ Params: { slug: string; pid: string }; Querystring: { key?: string } }>("/api/public/albums/:slug/photos/:pid", async (req, reply) => {
    const a = await publicAlbum(req.params.slug);
    const key = typeof req.query.key === "string" && /^[0-9a-f]{32,64}$/.test(req.query.key) ? hashKey(req.query.key) : null;
    if (!a || !key || !UUID.test(req.params.pid)) return reply.code(404).send({ error: "Foto non trovata" });
    const { rows } = await pool.query("DELETE FROM album_photos WHERE id = $1 AND album_id = $2 AND guest_key = $3 RETURNING file, thumb", [req.params.pid, a.id, key]);
    if (!rows[0]) return reply.code(404).send({ error: "Foto non trovata" });
    await storageRemove(a.id, [rows[0].file, rows[0].thumb]);
    return { ok: true };
  });

  // Foto su cui un ospite può mettere mi piace o lasciare una dedica: dell'album, visibile, e solo se gli sposi lasciano
  // agli ospiti la galleria e le reazioni.
  async function reactable(slug: string, pid: string) {
    const a = await publicAlbum(slug);
    if (!a || !UUID.test(pid) || !a.guest_gallery || !settingsOf(a).reactions) return null;
    const { rows } = await pool.query("SELECT id FROM album_photos WHERE id = $1 AND album_id = $2 AND NOT hidden", [pid, a.id]);
    return rows[0] ? a : null;
  }
  const keyOf = (v: unknown) => (typeof v === "string" && /^[0-9a-f]{32,64}$/.test(v) ? hashKey(v) : null);

  // Mi piace: on=true lo mette, on=false lo toglie. Uno per ospite e foto.
  app.post<{ Params: { slug: string; pid: string } }>("/api/public/albums/:slug/photos/:pid/like", async (req, reply) => {
    const b = (req.body ?? {}) as { key?: unknown; on?: unknown };
    const key = keyOf(b.key);
    if (!key) return reply.code(400).send({ error: "Chiave non valida: ricarica la pagina" });
    const a = await reactable(req.params.slug, req.params.pid);
    if (!a) return reply.code(404).send({ error: "Foto non trovata" });
    if (b.on === false) await pool.query("DELETE FROM album_likes WHERE photo_id = $1 AND guest_key = $2", [req.params.pid, key]);
    else await pool.query("INSERT INTO album_likes (photo_id, guest_key) VALUES ($1, $2) ON CONFLICT DO NOTHING", [req.params.pid, key]);
    const { rows } = await pool.query(
      "SELECT count(*)::int AS likes, bool_or(guest_key = $2) AS liked FROM album_likes WHERE photo_id = $1",
      [req.params.pid, key],
    );
    return { likes: rows[0].likes as number, liked: rows[0].liked === true };
  });

  // Dediche di una foto, dalla più vecchia. «mine» segna quelle dell'ospite (le può togliere).
  app.get<{ Params: { slug: string; pid: string }; Querystring: { key?: string } }>("/api/public/albums/:slug/photos/:pid/notes", async (req, reply) => {
    const a = await reactable(req.params.slug, req.params.pid);
    if (!a) return reply.code(404).send({ error: "Foto non trovata" });
    const key = keyOf(req.query.key);
    const { rows } = await pool.query("SELECT id, guest_name, guest_key, body, created_at FROM album_notes WHERE photo_id = $1 ORDER BY created_at LIMIT 200", [req.params.pid]);
    return { notes: rows.map((r) => ({ id: r.id, name: r.guest_name, body: r.body, createdAt: r.created_at, mine: key !== null && r.guest_key === key })) };
  });

  app.post<{ Params: { slug: string; pid: string } }>("/api/public/albums/:slug/photos/:pid/notes", async (req, reply) => {
    const b = (req.body ?? {}) as { key?: unknown; name?: unknown; body?: unknown };
    const key = keyOf(b.key);
    if (!key) return reply.code(400).send({ error: "Chiave non valida: ricarica la pagina" });
    const name = text(b.name, 60);
    if (!name) return reply.code(400).send({ error: "Scrivi il tuo nome" });
    const body = typeof b.body === "string" ? b.body.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, ALBUM_LIMITS.noteChars) : "";
    if (!body) return reply.code(400).send({ error: "Scrivi la dedica" });
    const a = await reactable(req.params.slug, req.params.pid);
    if (!a) return reply.code(404).send({ error: "Foto non trovata" });
    const { rows: c } = await pool.query("SELECT count(*)::int AS n FROM album_notes WHERE album_id = $1 AND guest_key = $2", [a.id, key]);
    if (c[0].n >= ALBUM_LIMITS.notesPerGuest) return reply.code(409).send({ error: "Hai già lasciato molte dediche: grazie!" });
    const id = randomUUID();
    const { rows } = await pool.query(
      "INSERT INTO album_notes (id, album_id, photo_id, guest_key, guest_name, body) VALUES ($1, $2, $3, $4, $5, $6) RETURNING created_at",
      [id, a.id, req.params.pid, key, name, body],
    );
    return reply.code(201).send({ id, name, body, createdAt: rows[0].created_at, mine: true });
  });

  app.delete<{ Params: { slug: string; nid: string }; Querystring: { key?: string } }>("/api/public/albums/:slug/notes/:nid", async (req, reply) => {
    const a = await publicAlbum(req.params.slug);
    const key = keyOf(req.query.key);
    if (!a || !key || !UUID.test(req.params.nid)) return reply.code(404).send({ error: "Dedica non trovata" });
    const { rowCount } = await pool.query("DELETE FROM album_notes WHERE id = $1 AND album_id = $2 AND guest_key = $3", [req.params.nid, a.id, key]);
    if (!rowCount) return reply.code(404).send({ error: "Dedica non trovata" });
    return { ok: true };
  });

  // File delle foto: il nome contiene l'id (non indovinabile). Le foto nascoste restano visibili solo al cliente.
  app.get<{ Params: { name: string } }>("/api/album-files/:name", async (req, reply) => {
    const m = /^([0-9a-f-]{36})(_t)?\.jpg$/i.exec(req.params.name);
    if (!m || !UUID.test(m[1])) return reply.code(404).send({ error: "File non trovato" });
    const { rows } = await pool.query("SELECT album_id, hidden, file, thumb FROM album_photos WHERE id = $1", [m[1]]);
    const r = rows[0];
    if (!r) return reply.code(404).send({ error: "File non trovato" });
    const file = storagePath(r.album_id, m[2] ? r.thumb : r.file);
    if (!fs.existsSync(file)) return reply.code(404).send({ error: "File non trovato" });
    if (req.query && (req.query as { download?: string }).download === "1") reply.header("Content-Disposition", `attachment; filename="foto-${m[1].slice(0, 8)}.jpg"`);
    return reply.type("image/jpeg").header("Cache-Control", r.hidden ? "private, no-store" : "public, max-age=31536000, immutable").header("X-Content-Type-Options", "nosniff").send(fs.createReadStream(file));
  });
}

// Per la console: cancella i file di un album eliminato.
export async function removeAlbumFiles(albumId: string) {
  if (!UUID.test(albumId)) return;
  await fs.promises.rm(path.join(ALBUM_DIR, albumId), { recursive: true, force: true });
}
