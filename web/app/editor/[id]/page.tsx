import { notFound, redirect } from "next/navigation";
import { Builder, type Manage } from "@/components/Builder";
import { ApiError, apiServer } from "@/lib/api";
import { isUuid } from "@/lib/ids";
import { getLang } from "@/lib/i18n";
import { SetupGate } from "@/components/SetupGate";

export const dynamic = "force-dynamic";

// Il builder si apre solo per un invito acquistato (o di prova). Senza sessione o con un invito non pagato si torna al profilo.
export default async function Editor({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  try {
    const manage = await apiServer<Manage>(`/api/invitations/${id}/manage`);
    // L'invito di un cliente aperto da un amministratore va nel builder admin, con i suoi strumenti.
    if (manage.adminEditing) redirect(`/admin/builder/${id}`);
    if (manage.status !== "paid") redirect("/account");
    const setupDone = Boolean((manage as { planner?: { setupDone?: boolean } }).planner?.setupDone);
    return (
      <SetupGate id={id} setupDone={setupDone} config={manage.config}>
        <Builder initial={manage} lang={await getLang()} />
      </SetupGate>
    );
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) redirect("/account");
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
}
