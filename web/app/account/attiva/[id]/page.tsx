import { redirect } from "next/navigation";
import { Nav } from "@/components/Nav";
import { ActivateTemplate } from "@/components/ActivateTemplate";
import { PlannerActivate } from "@/components/account/PlannerActivate";
import { AlbumActivate } from "@/components/account/AlbumActivate";
import "../../account.css";
import { apiPublic, apiServer } from "@/lib/api";
import { getLang } from "@/lib/i18n";
import type { TemplateCategory, ThemeManifest } from "@inviteme/shared";
import type { PendingPurchase } from "@/lib/pending";

export const dynamic = "force-dynamic";

// Attivazione di un acquisto: passi, scelta del template con anteprima, poi il builder.
export default async function Activate({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const lang = await getLang();
  let pending: PendingPurchase[];
  try {
    pending = await apiServer<PendingPurchase[]>("/api/account/pending");
  } catch {
    redirect("/account");
  }
  const item = pending.find((p) => p.id === id);
  if (!item) redirect("/account");
  const isEn = lang === "en";

  // Album fotografico: si collega a un invito o a un planner, oppure si scrivono i dati dell'evento.
  if (item.product === "album") {
    const [inv, pls] = await Promise.all([
      apiServer<{ id: string; title: string; status: string; tier?: string }[]>("/api/account/invitations").catch(() => []),
      apiServer<{ id: string; title: string }[]>("/api/account/planners").catch(() => []),
    ]);
    const invitations = inv.filter((r) => r.status === "paid" && r.tier !== "save_the_date").map((r) => ({ id: r.id, title: r.title }));
    const planners = pls.map((p) => ({ id: p.id, title: p.title }));
    return (
      <>
        <Nav current="account" lang={lang} />
        <main className="wrap narrow act-page">
          <a className="link act-back" href="/account">{isEn ? "← My account" : "← La mia area"}</a>
          <ol className="act-steps" aria-label={isEn ? "Steps" : "Passi"}>
            <li className="is-done"><span>1</span>{isEn ? "Purchase" : "Acquisto"}</li>
            <li className="is-on"><span>2</span>{isEn ? "Your event" : "Il tuo evento"}</li>
            <li><span>3</span>{isEn ? "Print the QR" : "Stampa il QR"}</li>
          </ol>
          <h1>{isEn ? "Open your photo album" : "Apri il tuo album fotografico"}</h1>
          <p className="lede">{isEn ? "Your guests scan a QR code at the event, write their name and upload their photos. Start by telling us which event it is." : "I vostri ospiti inquadrano un QR all'evento, scrivono il loro nome e caricano le foto. Iniziate dicendoci di quale evento si tratta."}</p>
          <AlbumActivate orderId={id} invitations={invitations} planners={planners} lang={isEn ? "en" : "it"} />
        </main>
      </>
    );
  }

  // Acquisto di un planner: nome e data dell'evento, invito da collegare facoltativo.
  if (item.product === "planner") {
    const rows = await apiServer<{ id: string; title: string; status: string; eventType?: string; plannerId: string | null }[]>("/api/account/invitations").catch(() => []);
    const free = rows.filter((r) => r.status === "paid" && !r.plannerId).map((r) => ({ id: r.id, title: r.title, eventType: r.eventType }));
    return (
      <>
        <Nav current="account" lang={lang} />
        <main className="wrap narrow act-page">
          <a className="link act-back" href="/account">{isEn ? "← My account" : "← La mia area"}</a>
          <ol className="act-steps" aria-label={isEn ? "Steps" : "Passi"}>
            <li className="is-done"><span>1</span>{isEn ? "Purchase" : "Acquisto"}</li>
            <li className="is-on"><span>2</span>{isEn ? "Your event" : "Il tuo evento"}</li>
            <li><span>3</span>{isEn ? "Organise" : "Organizza"}</li>
          </ol>
          <h1>{isEn ? "Start your planner" : "Inizia il tuo planner"}</h1>
          <p className="lede">{isEn ? "Give your event a name: tasks, budget, guests, tables and vendors will all be here." : "Dai un nome al tuo evento: attività, budget, invitati, tavoli e fornitori staranno tutti qui."}</p>
          <PlannerActivate orderId={id} invitations={free} lang={lang === "en" ? "en" : "it"} />
        </main>
      </>
    );
  }
  const catalog = await apiPublic<{ themes?: { enabled: boolean; premium?: boolean; categories?: string[]; manifest: ThemeManifest }[]; categories?: TemplateCategory[] }>("/api/catalog");
  // Template del tipo acquistato: Save the date o invito.
  const isStd = item.product === "savethedate";
  const enabled = (catalog?.themes ?? []).filter((t) => t.enabled && (t.manifest.kind === "savethedate") === isStd);
  // Invito base: i template Premium restano visibili, in fondo e con il lucchetto.
  const basic = item.plan === "base";
  const templates = (basic ? [...enabled.filter((t) => !t.premium), ...enabled.filter((t) => t.premium)] : enabled).map((t) => t.manifest);
  const locked = basic ? enabled.filter((t) => t.premium).map((t) => t.manifest.id) : [];
  // Categorie per la navigazione (Matrimoni, Compleanni…): solo quelle con almeno un template attivo.
  const themeCategories = Object.fromEntries(enabled.map((t) => [t.manifest.id, t.categories ?? []]));
  const categories = (catalog?.categories ?? []).filter((c) => enabled.some((t) => t.categories?.includes(c.id)));

  return (
    <>
      <Nav current="account" lang={lang} />
      <main className="wrap narrow act-page">
        <a className="link act-back" href={item.pro ? "/pro" : "/account"}>{item.pro ? (isEn ? "← Pro area" : "← Area Pro") : isEn ? "← My invitations" : "← I miei inviti"}</a>
        <ol className="act-steps" aria-label={isEn ? "Steps" : "Passi"}>
          <li className="is-done"><span>1</span>{isEn ? "Purchase" : "Acquisto"}</li>
          <li className="is-on"><span>2</span>{isEn ? "Template" : "Template"}</li>
          <li><span>3</span>{isEn ? "Build and publish" : "Personalizza e pubblica"}</li>
        </ol>
        <h1>{isStd ? (isEn ? "Choose your save the date" : "Scegli il tuo Save the date") : isEn ? "Choose your template" : "Scegli il tuo template"}</h1>
        <p className="lede">
          {isEn
            ? isStd ? "A single animated page with your photo, names, date and countdown, to send before the invitation. Choose the style." : "Browse the templates and open the preview, with or without the envelope. Your invitation starts from the one you choose."
            : isStd ? "Una pagina sola, animata, con la vostra foto, i nomi, la data e il conto alla rovescia, da mandare prima dell'invito. Scegliete lo stile." : "Sfoglia i template e apri l'anteprima, con o senza busta. Il tuo invito parte da quello che scegli."}
        </p>
        {basic && (
          <p className="act-basic">
            {isEn
              ? "You bought the basic invitation: choose among the templates included. The ones marked Premium are part of the full invitation."
              : "Hai acquistato l'invito base: scegli tra i template inclusi. Quelli con il lucchetto Premium fanno parte dell'invito completo."}
          </p>
        )}
        <ActivateTemplate orderId={id} templates={templates} locked={locked} categories={categories} themeCategories={themeCategories} initialEventType={item.pro ? item.eventType : undefined} />
      </main>
    </>
  );
}
