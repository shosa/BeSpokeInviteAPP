import { randomUUID } from "crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { pool } from "./db";
import { createAccessToken, currentUser } from "./auth";
import { accessEmail, appUrl, purchaseEmail, sendMail } from "./mail";
import { getLastMailResult } from "./mailSettings";
import { getShopifyIds } from "./shopifySettings";
import { loadAssistantSettings } from "./assistantSettings";

// Console admin: panoramica (cose da fare e attività, niente importi: quelli stanno su Shopify), scheda cliente,
// acquisti assegnati a mano, link di accesso, elenco planner, ricerca ovunque e uso dei template.

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<boolean>;
type Deps = { requireAdmin: Guard; enabledThemeIds: () => Promise<{ id: string; name: string; enabled: boolean }[]> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
// Un acquisto è «da attivare» finché non ha né invito né planner.
const PENDING = "o.source = 'shopify' AND o.status = 'paid' AND o.invitation_id IS NULL AND o.planner_id IS NULL AND o.album_id IS NULL";
const GRANT_REASONS = ["omaggio", "sostituzione", "prova", "fuori-shopify"] as const;

export function registerAdminConsole(app: FastifyInstance, deps: Deps) {
  const { requireAdmin } = deps;

  app.get("/api/admin/overview", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const [counts, stale, recent, past, editing, idle] = await Promise.all([
      pool.query(`SELECT
          (SELECT count(*)::int FROM orders o WHERE ${PENDING}) AS pending,
          (SELECT count(*)::int FROM invitations WHERE status = 'paid' AND edit_count >= 1) AS live,
          (SELECT count(*)::int FROM invitations WHERE status = 'paid' AND edit_count = 0) AS in_progress,
          (SELECT count(*)::int FROM invitations WHERE edit_count >= 1 AND created_at > now() - interval '30 days') AS published_30,
          (SELECT count(*)::int FROM planners) AS planners,
          (SELECT count(*)::int FROM planners WHERE invitation_id IS NOT NULL) AS planners_linked,
          (SELECT count(*)::int FROM rsvps WHERE created_at > now() - interval '7 days') AS rsvps_7,
          (SELECT count(*)::int FROM users WHERE created_at > now() - interval '30 days') AS customers_30`),
      pool.query(`SELECT o.id, o.created_at, COALESCE(o.draft->>'product', 'invitation') AS product, u.id AS user_id, u.name, u.email
                  FROM orders o JOIN users u ON u.id = o.user_id
                  WHERE ${PENDING} AND o.created_at < now() - interval '3 days' ORDER BY o.created_at LIMIT 10`),
      // Attività recente: acquisti, pubblicazioni, planner e risposte, senza importi.
      pool.query(`(SELECT 'order' AS kind, o.created_at AS at, COALESCE(o.draft->>'product', 'invitation') AS detail, u.name AS who, u.id AS user_id, NULL::text AS ref
                    FROM orders o LEFT JOIN users u ON u.id = o.user_id ORDER BY o.created_at DESC LIMIT 8)
                  UNION ALL
                  (SELECT 'planner', p.created_at, p.title, u.name, u.id, p.id::text FROM planners p JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT 8)
                  UNION ALL
                  (SELECT 'rsvp', r.created_at, i.config->'event'->>'title', NULL, i.user_id, i.id::text FROM rsvps r JOIN invitations i ON i.id = r.invitation_id ORDER BY r.created_at DESC LIMIT 8)
                  UNION ALL
                  (SELECT 'invitation', i.created_at, i.config->'event'->>'title', u.name, u.id, i.id::text FROM invitations i JOIN users u ON u.id = i.user_id ORDER BY i.created_at DESC LIMIT 8)
                  UNION ALL
                  (SELECT 'publish', e.created_at, i.config->'event'->>'title', u.name, u.id, i.id::text FROM invitation_edits e JOIN invitations i ON i.id = e.invitation_id LEFT JOIN users u ON u.id = e.user_id WHERE e.kind = 'publish' ORDER BY e.created_at DESC LIMIT 8)
                  ORDER BY at DESC LIMIT 12`),
      pool.query(`SELECT count(*)::int AS n FROM invitations
                  WHERE edit_count >= 1 AND (config->'event'->>'eventDate') ~ '^\\d{4}-\\d{2}-\\d{2}$'
                    AND (config->'event'->>'eventDate')::date < current_date - 7`),
      // Adesso nell'editor: inviti con l'editor aperto nell'ultimo minuto e mezzo.
      pool.query(`SELECT i.id, i.config->'event'->>'title' AS title, u.id AS user_id, u.name, u.email, i.editor_seen_at,
                         (SELECT min(e.created_at) FROM invitation_edits e WHERE e.invitation_id = i.id AND e.created_at > now() - interval '3 hours') AS since
                  FROM invitations i JOIN users u ON u.id = i.user_id
                  WHERE i.editor_seen_at > now() - interval '90 seconds' ORDER BY i.editor_seen_at DESC LIMIT 12`),
      // Attivati ma mai pubblicati, fermi da più di 7 giorni: da ricontattare.
      pool.query(`SELECT count(*)::int AS n FROM invitations
                  WHERE status = 'paid' AND edit_count = 0 AND COALESCE(last_edit_at, created_at) < now() - interval '7 days'`),
    ]);
    const themes = await deps.enabledThemeIds();
    const mail = getLastMailResult();
    const todo: { kind: string; count?: number }[] = [];
    if (!getShopifyIds().plannerProductId) todo.push({ kind: "shopify-planner" });
    if (stale.rows.length) todo.push({ kind: "stale-pending", count: stale.rows.length });
    if (mail && !mail.ok) todo.push({ kind: "mail-failed" });
    const off = themes.filter((t) => !t.enabled);
    if (off.length) todo.push({ kind: "themes-off", count: off.length });
    if (past.rows[0].n > 0) todo.push({ kind: "past-events", count: past.rows[0].n });
    if (idle.rows[0].n > 0) todo.push({ kind: "idle-unpublished", count: idle.rows[0].n });
    return { counts: counts.rows[0], stale: stale.rows, todo, mail, themesOff: off.map((t) => t.name), recent: recent.rows, editing: editing.rows };
  });

  // Scheda cliente: inviti, planner, acquisti da attivare e storia degli ordini (senza importi).
  app.get<{ Params: { id: string } }>("/api/admin/users/:id", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "Utente non trovato" });
    const id = req.params.id;
    const { rows: users } = await pool.query("SELECT id, email, name, role, created_at, phone, source, notes, tags, EXISTS (SELECT 1 FROM pro_studios ps WHERE ps.user_id = users.id) AS pro FROM users WHERE id = $1", [id]);
    if (!users[0]) return reply.code(404).send({ error: "Utente non trovato" });
    const [invitations, planners, pending, orders, albums] = await Promise.all([
      pool.query(`SELECT i.id, i.slug, i.status, i.tier, i.edit_count, i.views, i.created_at, i.config->>'themeId' AS theme,
                         i.config->'event'->>'title' AS title, i.config->'event'->>'eventDate' AS event_date,
                         (SELECT count(*)::int FROM rsvps r WHERE r.invitation_id = i.id) AS rsvps,
                         i.assistant_calls, i.assistant_bonus, (i.editor_seen_at > now() - interval '90 seconds') AS live, i.last_edit_at, i.theme_changed_at
                  FROM invitations i WHERE i.user_id = $1 ORDER BY i.created_at DESC`, [id]),
      pool.query(`SELECT p.id, p.title, to_char(p.event_date, 'YYYY-MM-DD') AS event_date, p.invitation_id, p.created_at,
                         (SELECT count(*)::int FROM planner_tasks t WHERE t.planner_id = p.id) AS tasks,
                         (SELECT count(*)::int FROM planner_tasks t WHERE t.planner_id = p.id AND t.done) AS tasks_done
                  FROM planners p WHERE p.user_id = $1 ORDER BY p.created_at DESC`, [id]),
      pool.query(`SELECT o.id, o.created_at, COALESCE(o.draft->>'product', 'invitation') AS product, COALESCE(o.draft->>'plan', 'full') AS plan, o.draft->'manual' AS manual
                  FROM orders o WHERE o.user_id = $1 AND ${PENDING} ORDER BY o.created_at`, [id]),
      pool.query(`SELECT o.id, o.created_at, o.status, o.kind, COALESCE(o.draft->>'product', 'invitation') AS product, COALESCE(o.draft->>'plan', 'full') AS plan,
                         o.draft->'manual' AS manual, o.invitation_id, o.planner_id, o.album_id
                  FROM orders o LEFT JOIN invitations i ON i.id = o.invitation_id
                  WHERE COALESCE(i.user_id, o.user_id) = $1 ORDER BY o.created_at DESC LIMIT 30`, [id]),
      pool.query(`SELECT a.id, a.slug, a.title, to_char(a.event_date, 'YYYY-MM-DD') AS event_date, a.photo_limit, a.uploads_open, a.created_at,
                         (SELECT count(*)::int FROM album_photos p WHERE p.album_id = a.id) AS photos,
                         (SELECT count(DISTINCT guest_key)::int FROM album_photos p WHERE p.album_id = a.id) AS guests
                  FROM albums a WHERE a.user_id = $1 ORDER BY a.created_at DESC`, [id]),
    ]);
    const aiLimit = (await loadAssistantSettings()).settings.callLimit;
    return { user: users[0], invitations: invitations.rows.map((r) => ({ ...r, assistant_limit: aiLimit + (r.assistant_bonus ?? 0) })), planners: planners.rows, pending: pending.rows, orders: orders.rows, albums: albums.rows };
  });

  // Assegna un acquisto a mano: compare nell'area del cliente come «da attivare», come uno dal negozio.
  app.post<{ Params: { id: string } }>("/api/admin/users/:id/grant", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "Utente non trovato" });
    // Uno studio Pro non riceve acquisti a mano: lavora a crediti, che si assegnano dalla sezione Wedding planner (Pro).
    if ((await pool.query("SELECT 1 FROM pro_studios WHERE user_id = $1", [req.params.id])).rows[0]) {
      return reply.code(409).send({ error: "Questo cliente è uno studio Pro: assegna i crediti dalla sezione Wedding planner (Pro)" });
    }
    const b = (req.body ?? {}) as { product?: unknown; qty?: unknown; reason?: unknown; notify?: unknown };
    // invitation: Invito VIP (tutti i template, include il planner); premium: Invito Premium (tutti i template, senza
    // planner; solo dalla console); basic: invito base (solo template non Premium, senza planner); planner: solo il planner.
    // savethedate: solo il Save the date. L'Invito VIP (invitation) lo include.
    const product = b.product === "planner" || b.product === "basic" || b.product === "premium" || b.product === "savethedate" || b.product === "album" ? b.product : "invitation";
    const qty = Math.max(1, Math.min(10, Math.round(Number(b.qty) || 1)));
    const reason = (GRANT_REASONS as readonly string[]).includes(String(b.reason)) ? String(b.reason) : "omaggio";
    const { rows: users } = await pool.query("SELECT id, email FROM users WHERE id = $1", [req.params.id]);
    if (!users[0]) return reply.code(404).send({ error: "Utente non trovato" });
    const manual = { reason, at: new Date().toISOString(), by: (await currentUser(req))?.email ?? null };
    const invitationDraft = { model: "invitation-rsvp", themeId: "", eventType: "wedding", addons: [], tier: "rsvp", manual, ...(product === "basic" ? { plan: "base" } : product === "premium" ? { plan: "premium" } : {}) };
    const rows: Record<string, unknown>[] = [];
    for (let n = 0; n < qty; n++) {
      if (product !== "planner" && product !== "savethedate" && product !== "album") rows.push(invitationDraft);
      if (product === "invitation" || product === "savethedate") rows.push({ product: "savethedate", model: "invitation-rsvp", themeId: "", eventType: "wedding", addons: [], tier: "save_the_date", manual });
      if (product === "planner" || product === "invitation") rows.push({ product: "planner", manual });
      // L'Invito VIP include anche l'album fotografico.
      if (product === "album" || product === "invitation") rows.push({ product: "album", manual });
    }
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    for (const draft of rows) {
      await pool.query(
        "INSERT INTO orders (id, user_id, invitation_id, amount_cents, currency, source, status, kind, draft) VALUES ($1, $2, NULL, 0, 'EUR', 'shopify', 'paid', 'initial', $3)",
        [`manuale-${stamp}-${randomUUID().slice(0, 8)}`, users[0].id, JSON.stringify(draft)],
      );
    }
    await pool.query("INSERT INTO events (type, invitation_id) VALUES ('admin_grant', NULL)");
    let mailed = false;
    if (b.notify === true) {
      const token = await createAccessToken(users[0].id);
      const link = `${appUrl()}/accesso/${token}`;
      const lang = req.cookies.lang === "en" ? "en" : "it";
      mailed = await sendMail(product === "planner" || product === "album" ? accessEmail({ to: users[0].email, link, lang }) : purchaseEmail({ to: users[0].email, link, lang }), "order")
        .then(() => true)
        .catch(() => false);
    }
    return { ok: true, added: rows.length, mailed };
  });

  // Togli un acquisto da attivare (solo se non è stato ancora usato).
  app.delete<{ Params: { id: string } }>("/api/admin/pending/:id", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const { rowCount } = await pool.query(`DELETE FROM orders o WHERE o.id = $1 AND ${PENDING}`, [req.params.id]);
    if (!rowCount) return reply.code(404).send({ error: "Acquisto non trovato o già attivato" });
    return { ok: true };
  });

  // Manda (o rimanda) il link personale per entrare.
  app.post<{ Params: { id: string } }>("/api/admin/users/:id/access-link", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "Utente non trovato" });
    const { rows } = await pool.query("SELECT id, email FROM users WHERE id = $1", [req.params.id]);
    if (!rows[0]) return reply.code(404).send({ error: "Utente non trovato" });
    const token = await createAccessToken(rows[0].id);
    const lang = req.cookies.lang === "en" ? "en" : "it";
    try {
      await sendMail(accessEmail({ to: rows[0].email, link: `${appUrl()}/accesso/${token}`, lang }), "other");
    } catch {
      return reply.code(502).send({ error: "Email non inviata" });
    }
    return { ok: true };
  });

  app.get<{ Querystring: { q?: string } }>("/api/admin/planners", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const q = (req.query.q ?? "").trim();
    const { rows } = await pool.query(
      `SELECT p.id, p.title, to_char(p.event_date, 'YYYY-MM-DD') AS event_date, p.venue, p.created_at, p.invitation_id,
              i.config->'event'->>'title' AS invitation_title, u.id AS user_id, u.name, u.email,
              (SELECT count(*)::int FROM planner_guests g WHERE g.planner_id = p.id) AS guests,
              (SELECT count(*)::int FROM planner_tasks t WHERE t.planner_id = p.id) AS tasks,
              (SELECT count(*)::int FROM planner_tasks t WHERE t.planner_id = p.id AND t.done) AS tasks_done,
              (p.pro_client_id IS NOT NULL OR EXISTS (SELECT 1 FROM pro_studios ps WHERE ps.user_id = p.user_id)) AS pro
       FROM planners p JOIN users u ON u.id = p.user_id LEFT JOIN invitations i ON i.id = p.invitation_id
       ${q ? "WHERE p.title ILIKE $1 OR u.email ILIKE $1 OR u.name ILIKE $1 OR p.id::text = $2" : ""}
       ORDER BY p.created_at DESC LIMIT 200`,
      q ? [`%${escapeLike(q)}%`, q] : [],
    );
    return rows;
  });

  // Cerca ovunque: clienti, inviti, planner e ordini, pochi risultati per tipo.
  app.get<{ Querystring: { q?: string } }>("/api/admin/search", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const q = (req.query.q ?? "").trim();
    if (q.length < 2) return { users: [], invitations: [], planners: [], orders: [] };
    const like = `%${escapeLike(q)}%`;
    const [users, invitations, planners, orders] = await Promise.all([
      pool.query("SELECT id, name, email FROM users WHERE name ILIKE $1 OR email ILIKE $1 OR phone ILIKE $1 ORDER BY created_at DESC LIMIT 5", [like]),
      pool.query(`SELECT i.id, i.slug, i.config->'event'->>'title' AS title, i.edit_count >= 1 AS live, u.email FROM invitations i JOIN users u ON u.id = i.user_id
                  WHERE i.slug ILIKE $1 OR coalesce(i.config->'event'->>'title', '') ILIKE $1 OR i.id::text ILIKE $1 ORDER BY i.created_at DESC LIMIT 5`, [like]),
      pool.query("SELECT p.id, p.title, u.email FROM planners p JOIN users u ON u.id = p.user_id WHERE p.title ILIKE $1 OR p.id::text ILIKE $1 ORDER BY p.created_at DESC LIMIT 5", [like]),
      pool.query(`SELECT o.id, COALESCE(o.draft->>'product', 'invitation') AS product, u.id AS user_id, u.email FROM orders o LEFT JOIN users u ON u.id = o.user_id
                  WHERE o.id ILIKE $1 OR u.email ILIKE $1 ORDER BY o.created_at DESC LIMIT 5`, [like]),
    ]);
    return { users: users.rows, invitations: invitations.rows, planners: planners.rows, orders: orders.rows };
  });

  // Quanti inviti usano ogni template.
  app.get("/api/admin/themes/usage", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const { rows } = await pool.query("SELECT config->>'themeId' AS theme, count(*)::int AS n FROM invitations GROUP BY 1");
    return Object.fromEntries(rows.filter((r) => r.theme).map((r) => [r.theme, r.n]));
  });

  // Salute dei template: per ognuno quanti inviti arrivano alla pubblicazione, in quanti giorni (mediana, dalla
  // creazione dell'invito alla prima pubblicazione), visite e risposte medie degli inviti online, cambi di template
  // in uscita e in entrata (registrati come eventi theme_changed dal 2026-12).
  app.get("/api/admin/themes/health", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const [stats, moves] = await Promise.all([
      pool.query(`WITH inv AS (
                    SELECT i.config->>'themeId' AS theme, i.edit_count >= 1 AS live, i.views,
                           EXTRACT(EPOCH FROM (COALESCE((SELECT min(e.created_at) FROM invitation_edits e WHERE e.invitation_id = i.id AND e.kind = 'publish'), i.last_published_at) - i.created_at)) / 86400 AS days,
                           (SELECT count(*) FROM rsvps r WHERE r.invitation_id = i.id) AS rsvps
                      FROM invitations i)
                  SELECT theme, count(*)::int AS n, count(*) FILTER (WHERE live)::int AS published,
                         percentile_cont(0.5) WITHIN GROUP (ORDER BY days) FILTER (WHERE live AND days IS NOT NULL) AS days,
                         avg(views) FILTER (WHERE live) AS views, avg(rsvps) FILTER (WHERE live) AS rsvps
                    FROM inv WHERE theme IS NOT NULL GROUP BY theme`),
      pool.query(`SELECT detail->>'from' AS from_id, detail->>'to' AS to_id, count(*)::int AS n FROM events
                   WHERE type = 'theme_changed' GROUP BY 1, 2`),
    ]);
    const out: Record<string, { n: number; published: number; days: number | null; views: number | null; rsvps: number | null; out: number; in: number }> = {};
    const at = (id: string) => (out[id] ??= { n: 0, published: 0, days: null, views: null, rsvps: null, out: 0, in: 0 });
    const num = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10);
    for (const r of stats.rows) Object.assign(at(r.theme), { n: r.n, published: r.published, days: num(r.days), views: num(r.views), rsvps: num(r.rsvps) });
    for (const r of moves.rows) {
      if (r.from_id) at(r.from_id).out += r.n;
      if (r.to_id) at(r.to_id).in += r.n;
    }
    return out;
  });
}
