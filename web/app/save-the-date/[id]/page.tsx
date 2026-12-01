import { notFound, redirect } from "next/navigation";
import { ArrowLeft, CalendarPlus, Eye, Globe, Languages, PenLine } from "lucide-react";
import { LOCALE_INFO, type InviteConfig, type Locale } from "@inviteme/shared";
import { Nav } from "@/components/Nav";
import { ShareLinkButton } from "@/components/account/ShareLinkButton";
import { CopyLink } from "@/components/CopyLink";
import { Flag } from "@/components/ui/Flag";
import { ApiError, apiServer } from "@/lib/api";
import { isUuid } from "@/lib/ids";
import { getLang } from "@/lib/i18n";
import { themeCopy } from "@/lib/catalogCopy";
import "./save-the-date.css";

export const dynamic = "force-dynamic";

type Manage = {
  id: string;
  slug: string;
  status: string;
  editCount: number;
  views: number;
  config: InviteConfig;
  catalog: { themes: { manifest: { id: string; name: string; nameEn?: string; themeColor: string; kind?: string } }[] };
};

const days = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(`${iso}T12:00:00`);
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return Math.round((d.getTime() - today.getTime()) / 86_400_000);
};

// Gestione di un Save the date: il link da mandare (condividi, copia, apri), le visite, le lingue, il calendario e la
// modifica. Niente risposte né ospiti: il Save the date fissa la data, le conferme arrivano con l'invito.
export default async function SaveTheDateManage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const lang = await getLang();
  const en = lang === "en";
  const t = (it: string, eng: string) => (en ? eng : it);
  let m: Manage;
  try {
    m = await apiServer<Manage>(`/api/invitations/${id}/manage`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) redirect("/account");
    notFound();
  }
  if (!m.config.blocks.some((b) => b.type === "savethedate")) redirect(`/inviti/${id}/risposte`);
  const published = m.editCount >= 1;
  const path = `/s/${m.slug}`;
  const ev = m.config.event as Record<string, unknown>;
  const title = String(ev.title ?? "") || t("Il vostro Save the date", "Your save the date");
  const date = String(ev.eventDate ?? "");
  const left = days(date);
  const theme = m.catalog.themes.find((x) => x.manifest.id === m.config.themeId)?.manifest;
  const langs: Locale[] = [m.config.locale, ...(m.config.extraLocales ?? [])];
  const longDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Intl.DateTimeFormat(en ? "en-GB" : "it-IT", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${date}T12:00:00`)) : t("Data da fissare", "Date to set");

  return (
    <>
      <Nav current="account" lang={lang} />
      <main className="wrap std-m">
        <a className="back-link" href="/account#save-the-date"><ArrowLeft size={16} aria-hidden="true" /> {t("La mia area", "My account")}</a>

        <section className="std-m-hero" style={{ ["--std-tint" as string]: theme?.themeColor ?? "#f6f3f0" }}>
          <div className="std-m-thumb" aria-hidden="true">
            {theme && <img src={`/api/themes/${encodeURIComponent(theme.id)}/cover.jpg`} alt="" />}
          </div>
          <div className="std-m-head">
            <p className="kicker">Save the date{theme ? ` · ${themeCopy(theme, lang)}` : ""}</p>
            <h1>{title}</h1>
            <p className="std-m-when">{longDate}{left !== null && left > 0 ? <> · <strong>{left}</strong> {left === 1 ? t("giorno", "day") : t("giorni", "days")}</> : null}</p>
            <p className={`std-m-state${published ? " is-live" : ""}`}><i aria-hidden="true" />{published ? t("Online", "Live") : t("Non ancora pubblicato", "Not published yet")}</p>
          </div>
        </section>

        {published ? (
          <section className="std-m-card" aria-labelledby="std-m-link">
            <h2 id="std-m-link">{t("Il link da mandare", "The link to send")}</h2>
            <p className="hint">{t("Mandatelo a chi volete avvisare: si apre su qualsiasi telefono, senza app.", "Send it to everyone you want to tell: it opens on any phone, no app needed.")}</p>
            <div className="std-m-url"><Globe size={16} aria-hidden="true" /><code>{path}</code></div>
            <div className="std-m-actions">
              <ShareLinkButton className="btn solid" path={path} title={title} label={t("Condividi", "Share")} />
              <CopyLink path={path} lang={lang} />
              <a className="btn outline" href={path} target="_blank" rel="noreferrer"><Eye size={17} aria-hidden="true" /> {t("Apri", "Open")}</a>
            </div>
          </section>
        ) : (
          <section className="std-m-card" aria-labelledby="std-m-next">
            <h2 id="std-m-next">{t("Manca poco", "Almost there")}</h2>
            <p className="hint">{t("Completate foto, frase e luogo nel builder, poi pubblicate: riceverete il link da mandare.", "Finish the photo, phrase and place in the builder, then publish: you'll get the link to send.")}</p>
            <div className="std-m-actions"><a className="btn solid" href={`/editor/${id}`}><PenLine size={17} aria-hidden="true" /> {t("Completa e pubblica", "Finish and publish")}</a></div>
          </section>
        )}

        <div className="std-m-grid">
          <section className="std-m-card">
            <h2><Eye size={18} aria-hidden="true" /> {t("Visite", "Views")}</h2>
            <p className="std-m-num">{m.views}</p>
            <p className="hint">{t("Quante volte è stato aperto il link.", "How many times the link has been opened.")}</p>
          </section>
          <section className="std-m-card">
            <h2><Languages size={18} aria-hidden="true" /> {t("Lingue", "Languages")}</h2>
            <ul className="std-m-langs">{langs.map((l) => <li key={l}><Flag locale={l} /> {en ? LOCALE_INFO[l].en : LOCALE_INFO[l].it}</li>)}</ul>
            <p className="hint">{t("Gli ospiti scelgono la lingua dal pulsante in alto a destra. Le lingue si cambiano nel builder.", "Guests choose the language from the button at the top right. Change languages in the builder.")}</p>
          </section>
          <section className="std-m-card">
            <h2><CalendarPlus size={18} aria-hidden="true" /> {t("Calendario", "Calendar")}</h2>
            <p className="hint">{t("Gli ospiti salvano la data con «Aggiungi al calendario». Potete provarlo anche voi.", "Guests save the date with «Add to calendar». You can try it too.")}</p>
            {published && <a className="link" href={`/api/public/invitations/${encodeURIComponent(m.slug)}/calendar.ics`}>{t("Scarica l'evento", "Download the event")}</a>}
          </section>
        </div>

        <div className="std-m-foot">
          <a className="btn outline" href={`/editor/${id}`}><PenLine size={17} aria-hidden="true" /> {t("Modifica nel builder", "Edit in the builder")}</a>
          <p className="hint">{t("Le modifiche arrivano agli ospiti quando pubblicate di nuovo.", "Changes reach guests when you publish again.")}</p>
        </div>
      </main>
    </>
  );
}
