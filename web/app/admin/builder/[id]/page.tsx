import { notFound, redirect } from "next/navigation";
import { Builder, type Manage } from "@/components/Builder";
import { ApiError, apiServer } from "@/lib/api";
import { isUuid } from "@/lib/ids";
import { getLang } from "@/lib/i18n";

export const dynamic = "force-dynamic";

// Builder dell'amministratore: un indirizzo a parte (/admin/builder/<id>), aperto dalla console. Rispetto a quello del
// cliente salta la configurazione iniziale e l'obbligo di acquisto, torna alla scheda dell'invito in console e ha gli
// strumenti in più (file del template sostituiti per questo invito: busta-video su misura, sfondi, grafiche).
export default async function AdminBuilder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  let me: { user: { role: string } | null } = { user: null };
  try {
    me = await apiServer("/api/auth/me");
  } catch {
    me = { user: null };
  }
  if (me.user?.role !== "admin") redirect(`/editor/${id}`);
  try {
    const manage = await apiServer<Manage>(`/api/invitations/${id}/manage`);
    return <Builder initial={manage} lang={await getLang()} admin />;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) redirect("/admin");
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
}
