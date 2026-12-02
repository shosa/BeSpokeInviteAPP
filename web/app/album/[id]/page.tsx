import { notFound, redirect } from "next/navigation";
import { Nav } from "@/components/Nav";
import { AlbumDashboard, type AlbumData } from "@/components/album/AlbumDashboard";
import { ApiError, apiServer } from "@/lib/api";
import { isUuid } from "@/lib/ids";
import { getLang } from "@/lib/i18n";
import "@/components/album/album.css";

export const dynamic = "force-dynamic";

// Cruscotto dell'album fotografico (cliente, o amministratore dalla console): panoramica, foto, stampa, impostazioni.
export default async function AlbumPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ nuovo?: string }> }) {
  const { id } = await params;
  const { nuovo } = await searchParams;
  if (!isUuid(id)) notFound();
  const lang = await getLang();
  let data: AlbumData;
  try {
    data = await apiServer<AlbumData>(`/api/albums/${id}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) redirect("/account");
    notFound();
  }
  return (
    <>
      <Nav current="account" lang={lang} />
      <AlbumDashboard initial={data} lang={lang === "en" ? "en" : "it"} fresh={nuovo === "1"} />
    </>
  );
}
