import { cookies } from "next/headers";

const API = process.env.API_INTERNAL_URL ?? "http://localhost:4000";

// Pagine pubbliche: gli inviti stanno su /i/<link>, i Save the date su /s/<link>. Il motore dell'API genera la pagina
// e dice di che tipo è (intestazione x-bespoke-kind): se il link usa la cartella sbagliata, si rimanda a quella
// giusta, così nessun link già mandato smette di funzionare.
// Pagina non (ancora) pubblicata: per un amministratore collegato si mostra l'anteprima admin, per tutti gli altri
// resta non trovata.
export async function publicPage(req: Request, slug: string, folder: "i" | "s"): Promise<Response> {
  const url = new URL(req.url);
  // Lingua: quella scelta dal selettore (?lang=) o, se manca, quella del browser dell'ospite.
  const lang = url.searchParams.get("lang");
  const q = lang && /^[a-z]{2}$/.test(lang) ? `?lang=${lang}` : "";
  const res = await fetch(`${API}/api/public/invitations/${encodeURIComponent(slug)}/page${q}`, { cache: "no-store", headers: { "accept-language": req.headers.get("accept-language") ?? "" } }).catch(() => null);
  if (res && res.ok) {
    const right = res.headers.get("x-bespoke-kind") === "savethedate" ? "s" : "i";
    if (right !== folder) return new Response(null, { status: 308, headers: { location: `/${right}/${encodeURIComponent(slug)}${url.search}` } });
    return new Response(await res.text(), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
  }
  if (res && res.status !== 404) return new Response(folder === "s" ? "Save the date non disponibile" : "Invito non disponibile", { status: res.status, headers: { "content-type": "text/plain; charset=utf-8" } });
  const admin = await adminPreview(slug);
  if (admin) return new Response(admin, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
  return new Response(folder === "s" ? "Save the date non trovato" : "Invito non trovato", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
}

async function adminPreview(slug: string): Promise<string | null> {
  const jar = await cookies();
  const cookie = jar.getAll().map((c) => `${c.name}=${c.value}`).join("; ");
  if (!cookie) return null;
  const res = await fetch(`${API}/api/admin/invitations/${encodeURIComponent(slug)}/view`, { headers: { cookie }, cache: "no-store" }).catch(() => null);
  return res && res.ok ? res.text() : null;
}
