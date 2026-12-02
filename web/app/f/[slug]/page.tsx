import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { AlbumGuest, type PublicAlbum } from "@/components/album/AlbumGuest";
import { apiPublic } from "@/lib/api";
import { getLang } from "@/lib/i18n";
import "@/components/album/album-guest.css";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z2-9]{10}$/;

async function load(slug: string) {
  if (!SLUG.test(slug)) return null;
  return apiPublic<PublicAlbum>(`/api/public/albums/${slug}`).catch(() => null);
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const a = await load(slug);
  return {
    title: a ? `${a.title} · ${(await getLang()) === "en" ? "Photo album" : "Album fotografico"}` : "Album",
    robots: { index: false, follow: false },
  };
}
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#f7f3ee" };

// Pagina pubblica dell'album (dal QR stampato): l'ospite scrive il nome e carica le sue foto.
export default async function AlbumPublic({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const a = await load(slug);
  if (!a) notFound();
  const lang = await getLang();
  return <AlbumGuest slug={slug} initial={a} lang={lang === "en" ? "en" : "it"} />;
}
