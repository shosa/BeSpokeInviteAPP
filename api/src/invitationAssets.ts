import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ADDON_KEYS, type InviteConfig } from "@inviteme/shared";
import { pool } from "./db";
import { themes } from "./catalog";
import { MediaError, convertMedia, INPUT_TYPES, readUpload, uploadLimits, type MediaKind } from "./media";
import { MEDIA_URL, THEME_ASSET_KEY, renderInvitePage, themeAssetsBase, type AssetOverrides } from "./engine/page";

// File del template sostituiti per un solo invito, dall'amministratore: busta-video su misura, sfondi, grafiche.
// Stanno fuori dalla configurazione (colonna asset_overrides), così il cliente non li vede, non li cambia e non li perde
// salvando o pubblicando. Valgono subito ovunque: pagina online, anteprima del builder, anteprima della console.
//
// asset_overrides = {
//   envelope?: "/api/media/<file>.mp4",          busta-video propria (anche su un template con la busta disegnata)
//   envelopePoster?: "/api/media/<file>.jpg",    immagine iniziale della busta
//   files?: { "<themeId>": { "assets/<file>": "/api/media/<file>" } }   file del template, per template
//   blocks?: { "<themeId>": { "<tipo>": "<template html>" } }          markup su misura di un blocco, per template
//   css?: { "<themeId>": "<regole css>" }                              stile del markup su misura
// }
// I file del template sono per template: se il cliente cambia template, le sostituzioni del vecchio restano da parte
// e tornano se si torna a quel template. La busta propria vale per qualsiasi template.

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<boolean>;
type Stored = { envelope?: string; envelopePoster?: string; files?: Record<string, Record<string, string>>; blocks?: Record<string, Record<string, string>>; css?: Record<string, string> };

// Markup e stile su misura: stesse regole dei blocchi dei temi (niente script, stili o gestori inline).
const BAD_HTML = /<\s*\/?\s*(script|style|link|html|head|body|base|meta|iframe|object|embed)\b|\son[a-z]+\s*=/i;
const BAD_CSS = /@import|expression\s*\(|javascript:|url\(\s*["']?(?!assets\/|data:image\/)/i;
function ownBlocks(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== "object") return undefined;
  const out = Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k, h]) => /^[a-z-]+$/.test(k) && typeof h === "string" && h.length < 20_000 && !BAD_HTML.test(h))) as Record<string, string>;
  return Object.keys(out).length ? out : undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIDEO = /\.(mp4|webm|mov)$/i;
const IMAGE = /\.(jpe?g|png|webp|gif|avif|svg)$/i;

// Le sostituzioni da applicare alla pagina di un invito con il template indicato.
export function assetsFor(stored: unknown, themeId: string): AssetOverrides | undefined {
  if (!stored || typeof stored !== "object") return undefined;
  const s = stored as Stored;
  const files = s.files?.[themeId];
  const out: AssetOverrides = {
    ...(typeof s.envelope === "string" && MEDIA_URL.test(s.envelope) ? { envelope: s.envelope } : {}),
    ...(typeof s.envelopePoster === "string" && MEDIA_URL.test(s.envelopePoster) ? { envelopePoster: s.envelopePoster } : {}),
    ...(files && typeof files === "object" ? { files } : {}),
    ...(ownBlocks(s.blocks?.[themeId]) ? { blocks: ownBlocks(s.blocks?.[themeId]) } : {}),
    ...(typeof s.css?.[themeId] === "string" && s.css[themeId].length < 40_000 && !BAD_CSS.test(s.css[themeId]) ? { css: s.css[themeId] } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

// L'invito ha qualcosa su misura dall'amministratore (busta propria o un file del template sostituito, su qualunque
// template): da quel momento il cliente non cambia più template dal suo builder, perché il lavoro su misura andrebbe perso.
export function hasOverrides(stored: unknown): boolean {
  if (!stored || typeof stored !== "object") return false;
  const s = stored as Stored;
  if (typeof s.envelope === "string" || typeof s.envelopePoster === "string") return true;
  return [s.files, s.blocks].some((g) => Object.values(g ?? {}).some((f) => f && typeof f === "object" && Object.keys(f).length > 0));
}

type Slot = { key: string; kind: "video" | "image"; role: string; original: string; override: string | null };

// I file del template che la pagina di questo invito usa davvero (bozza e versione online), con il loro ruolo.
function slotsOf(themeId: string, configs: InviteConfig[], stored: Stored): Slot[] | null {
  const theme = themes().find((t) => t.manifest.id === themeId);
  if (!theme) return null;
  const m = theme.manifest;
  const base = themeAssetsBase(m.id);
  const used = new Set<string>();
  const re = new RegExp(`${base.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}/([^"'\\s)?#&,]+)`, "g");
  for (const config of configs) {
    // Con la busta (preview=false) e senza sostituzioni: si vedono i file originali del template.
    const html = renderInvitePage({ theme, config, slug: "x", features: new Set(ADDON_KEYS), runtime: "" });
    for (const r of html.matchAll(re)) used.add(`assets/${decodeURI(r[1])}`);
  }
  if (m.envelope) used.add(m.envelope.video);
  if (m.envelope?.poster) used.add(m.envelope.poster);
  for (const f of Object.values(m.backgroundVideo ?? {})) used.add(f);
  const cssRefs = new Set([...theme.css.matchAll(/assets\/[A-Za-z0-9._\/-]+/g)].map((x) => x[0]));
  const own = stored.files?.[themeId] ?? {};
  const role = (key: string): string => {
    if (key === m.envelope?.video) return "Busta (video)";
    if (key === m.envelope?.poster) return "Busta: immagine iniziale";
    if (key === m.backgroundVideo?.hero) return "Video di sfondo dell'intestazione";
    if (key === m.backgroundVideo?.body) return "Video di sfondo della pagina";
    if (cssRefs.has(key)) return VIDEO.test(key) ? "Video del template" : "Grafica del template";
    return VIDEO.test(key) ? "Video del template" : "Immagine del template";
  };
  const order = (s: Slot) => ["Busta (video)", "Busta: immagine iniziale", "Video di sfondo dell'intestazione", "Video di sfondo della pagina"].indexOf(s.role) + 1 || 9;
  return [...used]
    .filter((k) => THEME_ASSET_KEY.test(k) && (VIDEO.test(k) || IMAGE.test(k)))
    .map((key): Slot => ({ key, kind: VIDEO.test(key) ? "video" : "image", role: role(key), original: `${base}/${key.slice(7)}`, override: typeof own[key] === "string" && MEDIA_URL.test(own[key]) ? own[key] : null }))
    .sort((a, b) => order(a) - order(b) || a.role.localeCompare(b.role) || a.key.localeCompare(b.key));
}

export function registerInvitationAssets(app: FastifyInstance, requireAdmin: Guard) {
  async function load(id: string) {
    if (!UUID.test(id)) return null;
    const { rows } = await pool.query("SELECT id, config, published_config, asset_overrides, tier FROM invitations WHERE id = $1", [id]);
    return rows[0] ?? null;
  }

  async function describe(id: string) {
    const inv = await load(id);
    if (!inv) return null;
    const config = inv.config as InviteConfig;
    const stored = (inv.asset_overrides ?? {}) as Stored;
    const themeId = config.themeId;
    const configs = [config, ...(inv.published_config && (inv.published_config as InviteConfig).themeId === themeId ? [inv.published_config as InviteConfig] : [])];
    const theme = themes().find((t) => t.manifest.id === themeId);
    const isStd = inv.tier === "save_the_date" || theme?.manifest.kind === "savethedate";
    // Template usati in passato con sostituzioni ancora da parte (tornano se il cliente torna a quel template).
    const parked = Object.entries(stored.files ?? {}).filter(([t, f]) => t !== themeId && Object.keys(f ?? {}).length).map(([t, f]) => ({ themeId: t, count: Object.keys(f).length }));
    return {
      themeId,
      themeName: theme?.manifest.name ?? themeId,
      isStd,
      themeEnvelope: theme?.manifest.envelope ? "video" : "drawn",
      envelope: isStd ? null : { video: stored.envelope ?? null, poster: stored.envelopePoster ?? null },
      slots: slotsOf(themeId, configs, stored) ?? [],
      parked,
    };
  }

  app.get<{ Params: { id: string } }>("/api/admin/invitations/:id/assets", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const out = await describe(req.params.id);
    if (!out) return reply.code(404).send({ error: "Invito non trovato" });
    return out;
  });

  // Carica un file e lo mette al posto di uno del template (slot = «assets/…») o come busta propria
  // (slot = «@envelope» per il filmato, «@envelopePoster» per l'immagine iniziale).
  app.post<{ Params: { id: string }; Querystring: { slot?: string } }>("/api/admin/invitations/:id/assets", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const inv = await load(req.params.id);
    if (!inv) return reply.code(404).send({ error: "Invito non trovato" });
    const slot = String(req.query.slot ?? "");
    const themeId = (inv.config as InviteConfig).themeId;
    let kind: MediaKind;
    if (slot === "@envelope") kind = "video";
    else if (slot === "@envelopePoster") kind = "photo";
    else if (THEME_ASSET_KEY.test(slot) && (VIDEO.test(slot) || IMAGE.test(slot))) kind = VIDEO.test(slot) ? "video" : "photo";
    else return reply.code(400).send({ error: "Elemento non valido" });
    if (slot.startsWith("@") && (inv.tier === "save_the_date" || themes().find((t) => t.manifest.id === themeId)?.manifest.kind === "savethedate")) {
      return reply.code(400).send({ error: "Il Save the date non ha la busta" });
    }
    const file = await req.file({ limits: uploadLimits(kind) });
    if (!file) return reply.code(400).send({ error: "Nessun file ricevuto" });
    const ext = INPUT_TYPES[kind][file.mimetype];
    if (!ext) return reply.code(415).send({ error: kind === "video" ? "Serve un video (mp4, mov, webm)" : "Serve un'immagine (jpg, png, webp, heic)" });
    let url: string;
    try {
      const buffer = await readUpload(file, kind);
      url = (await convertMedia(kind, buffer, ext, { high: true })).url;
    } catch (e) {
      if (e instanceof MediaError) return reply.code(e.status).send({ error: e.message });
      throw e;
    }
    if (slot === "@envelope") await pool.query("UPDATE invitations SET asset_overrides = asset_overrides || jsonb_build_object('envelope', $2::text) WHERE id = $1", [inv.id, url]);
    else if (slot === "@envelopePoster") await pool.query("UPDATE invitations SET asset_overrides = asset_overrides || jsonb_build_object('envelopePoster', $2::text) WHERE id = $1", [inv.id, url]);
    else {
      await pool.query(
        `UPDATE invitations SET asset_overrides = jsonb_set(
           jsonb_set(asset_overrides, '{files}', COALESCE(asset_overrides->'files', '{}'::jsonb)),
           ARRAY['files', $2::text], COALESCE(asset_overrides->'files'->$2, '{}'::jsonb) || jsonb_build_object($3::text, $4::text))
         WHERE id = $1`,
        [inv.id, themeId, slot, url],
      );
    }
    await pool.query("INSERT INTO events (type, invitation_id) VALUES ('admin_asset_override', $1)", [inv.id]);
    return reply.code(201).send(await describe(inv.id));
  });

  // Toglie una sostituzione: torna il file del template (o la busta del template). Il file caricato resta nella
  // libreria dei media finché la pulizia degli orfani non lo rimuove.
  app.delete<{ Params: { id: string }; Querystring: { slot?: string } }>("/api/admin/invitations/:id/assets", async (req, reply) => {
    if (!(await requireAdmin(req, reply))) return;
    const inv = await load(req.params.id);
    if (!inv) return reply.code(404).send({ error: "Invito non trovato" });
    const slot = String(req.query.slot ?? "");
    const themeId = (inv.config as InviteConfig).themeId;
    if (slot === "@envelope") await pool.query("UPDATE invitations SET asset_overrides = asset_overrides - 'envelope' - 'envelopePoster' WHERE id = $1", [inv.id]);
    else if (slot === "@envelopePoster") await pool.query("UPDATE invitations SET asset_overrides = asset_overrides - 'envelopePoster' WHERE id = $1", [inv.id]);
    else if (THEME_ASSET_KEY.test(slot)) await pool.query("UPDATE invitations SET asset_overrides = asset_overrides #- ARRAY['files', $2::text, $3::text] WHERE id = $1", [inv.id, themeId, slot]);
    else return reply.code(400).send({ error: "Elemento non valido" });
    return describe(inv.id);
  });
}
