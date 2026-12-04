"use client";

import { useEffect, useState } from "react";
import type { Catalog } from "@inviteme/shared";
import { ThemesAdmin } from "./ThemesAdmin";
import { AdminInvitations } from "./admin/AdminInvitations";
import { AdminMedia } from "./admin/AdminMedia";
import { AdminAgent } from "./admin/AdminAgent";
import { AdminMail } from "./admin/AdminMail";
import { AdminAssistant } from "./admin/AdminAssistant";
import type { Go, ShopifyState, Tab } from "./admin/types";
import { AdminOrders } from "./admin/AdminOrders";
import { AdminUsers } from "./admin/AdminUsers";
import { AdminShopify } from "./admin/AdminShopify";
import { AdminOverview } from "./admin/AdminOverview";
import { AdminPlanners } from "./admin/AdminPlanners";
import { AdminAlbums } from "./admin/AdminAlbums";
import { AdminEvents, type View } from "./admin/AdminEvents";
import { AdminPro } from "./admin/AdminPro";
import { CommandPalette } from "./admin/CommandPalette";
import { CrumbCtx, type Crumb } from "./admin/crumbs";
import { DialogHost } from "./admin/dialog";
import { MusicLibrary } from "./admin/MusicLibrary";
import { Camera, BookOpen, CalendarDays, CalendarHeart, Briefcase, LayoutDashboard, MoreHorizontal, ShoppingBag, Users, Mail, LayoutTemplate, Music, Image as ImageIcon, Search, Store, Send, Sparkles, X, type LucideIcon } from "lucide-react";
import "./admin/console.css";
import { useT } from "@/lib/lang";

// Navigazione per gruppi: la panoramica in cima, poi il CRM (eventi, clienti, ordini, studi Pro), i prodotti, il
// catalogo e le impostazioni.
const ICON: Record<Tab, LucideIcon> = { panoramica: LayoutDashboard, eventi: CalendarDays, ordini: ShoppingBag, clienti: Users, inviti: Mail, savethedate: CalendarHeart, album: Camera, planner: BookOpen, template: LayoutTemplate, "template-std": CalendarHeart, musica: Music, file: ImageIcon, shopify: Store, email: Send, assistente: Sparkles, pro: Briefcase };
type Pair = [string, string]; // [italiano, inglese]
const GROUPS: { title: Pair | null; items: { id: Tab; label: Pair; hint: Pair }[] }[] = [
  { title: null, items: [{ id: "panoramica", label: ["Panoramica", "Overview"], hint: ["Numeri del periodo, cose da fare e prossimi eventi.", "Numbers for the period, things to do and upcoming events."] }] },
  {
    title: ["CRM", "CRM"],
    items: [
      { id: "eventi", label: ["Eventi", "Events"], hint: ["Ogni evento raccoglie il cliente, i suoi contatti e tutto ciò che ha acquistato: inviti, Save the date, planner e album.", "Each event gathers the customer, their contacts and everything they bought: invitations, save the dates, planners and albums."] },
      { id: "clienti", label: ["Clienti", "Customers"], hint: ["Schede, contatti, acquisti assegnati e accesso.", "Profiles, contacts, assigned purchases and access."] },
      { id: "ordini", label: ["Ordini", "Orders"], hint: ["Acquisti da Shopify e dalla console, e la loro attivazione.", "Purchases from Shopify and the console, and their activation."] },
      { id: "pro", label: ["Wedding planner (Pro)", "Wedding planners (Pro)"], hint: ["Studi Pro, crediti e piani mensili.", "Pro studios, credits and monthly plans."] },
    ],
  },
  {
    title: ["Prodotti", "Products"],
    items: [
      { id: "inviti", label: ["Inviti", "Invitations"], hint: ["Tutti gli inviti dei clienti.", "All customer invitations."] },
      { id: "savethedate", label: ["Save the date", "Save the dates"], hint: ["Tutti i Save the date.", "All save the dates."] },
      { id: "planner", label: ["Planner", "Planners"], hint: ["Tutti i planner.", "All planners."] },
      { id: "album", label: ["Album fotografici", "Photo albums"], hint: ["Foto degli ospiti, spazio e tetti.", "Guest photos, storage and limits."] },
    ],
  },
  {
    title: ["Catalogo", "Catalogue"],
    items: [
      { id: "template", label: ["Template Inviti", "Invitation templates"], hint: ["Cosa scelgono i clienti.", "What customers choose from."] },
      { id: "template-std", label: ["Template Save the date", "Save the date templates"], hint: ["Stili dei Save the date, caricamento ZIP.", "Save the date styles, ZIP upload."] },
      { id: "musica", label: ["Musica", "Music"], hint: ["Libreria dei brani.", "Track library."] },
      { id: "file", label: ["File", "Files"], hint: ["Immagini e video caricati.", "Uploaded images and videos."] },
    ],
  },
  {
    title: ["Impostazioni", "Settings"],
    items: [
      { id: "shopify", label: ["Shopify", "Shopify"], hint: ["Collegamento al negozio.", "Shop connection."] },
      { id: "email", label: ["Email", "Email"], hint: ["Mittente, avvisi, promemoria e testi.", "Sender, notices, reminders and texts."] },
      { id: "assistente", label: ["BeSpoke AI", "BeSpoke AI"], hint: ["Modello e limiti.", "Model and limits."] },
    ],
  },
];
const ALL = GROUPS.flatMap((g) => g.items);
// Telefono: barra in basso come nel planner, con le sezioni principali, la ricerca e «Altro» per tutte le altre.
const MAIN_TABS: Tab[] = ["panoramica", "eventi", "ordini"];
const MORE_TABS = ALL.filter((x) => !MAIN_TABS.includes(x.id));

// Indirizzi delle sezioni: /admin/<sezione>[/<id>]. L'elenco planner è /admin/planners (/admin/planner/<id> è
// l'anteprima di un planner, una pagina a sé).
const SLUG: Record<Tab, string> = {
  panoramica: "", eventi: "eventi", ordini: "ordini", clienti: "clienti", pro: "wedding-planner", inviti: "inviti", savethedate: "save-the-date", album: "album",
  planner: "planners", template: "template-inviti", "template-std": "template-save-the-date", musica: "musica", file: "file",
  shopify: "shopify", email: "email", assistente: "bespoke-ai",
};
function parsePath(parts: string[]): { tab: Tab; id?: string } {
  const tab = (Object.keys(SLUG) as Tab[]).find((k) => SLUG[k] === (parts[0] ?? "")) ?? "panoramica";
  return { tab, id: parts[1] ? decodeURIComponent(parts[1]) : undefined };
}
const pathFor = (tab: Tab, id?: string) => `/admin${SLUG[tab] ? `/${SLUG[tab]}` : ""}${id ? `/${encodeURIComponent(id)}` : ""}`;

// Console admin di Bespoke Invite.
export function AdminConsole({ initialPath = [] }: { initialPath?: string[] }) {
  const tt = useT();
  const t = (p: Pair) => tt(p[0], p[1]);
  const start = parsePath(initialPath);
  const [tab, setTab] = useState<Tab>(start.tab);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [shopify, setShopify] = useState<ShopifyState | null>(null);
  const [clientId, setClientId] = useState<string | undefined>(undefined);
  const [invitationId, setInvitationId] = useState<string | undefined>(start.tab === "inviti" || start.tab === "savethedate" ? start.id : undefined);
  const [openUser, setOpenUser] = useState<string | undefined>(start.tab === "clienti" ? start.id : undefined);
  const [openOrder, setOpenOrder] = useState<string | undefined>(start.tab === "ordini" ? start.id : undefined);
  const [openPlanner, setOpenPlanner] = useState<string | undefined>(start.tab === "planner" ? start.id : undefined);
  const [openAlbum, setOpenAlbum] = useState<string | undefined>(start.tab === "album" ? start.id : undefined);
  const [openEvent, setOpenEvent] = useState<string | undefined>(start.tab === "eventi" ? start.id : undefined);
  const [openStudio, setOpenStudio] = useState<string | undefined>(start.tab === "pro" ? start.id : undefined);
  const [eventView, setEventView] = useState<View | undefined>(undefined);
  const [crumbs, setCrumbs] = useState<Crumb[] | null>(null);
  const [counts, setCounts] = useState<Partial<Record<Tab | "pending", number>>>({});

  // Indietro e avanti del browser: la console torna alla sezione (e alla scheda) dell'indirizzo.
  useEffect(() => {
    const onPop = () => {
      const parts = window.location.pathname.replace(/^\/admin\/?/, "").split("/").filter(Boolean);
      const { tab: next, id } = parsePath(parts);
      setTab(next);
      setOpenUser(next === "clienti" ? id : undefined);
      setOpenOrder(next === "ordini" ? id : undefined);
      setOpenPlanner(next === "planner" ? id : undefined);
      setOpenAlbum(next === "album" ? id : undefined);
      setOpenEvent(next === "eventi" ? id : undefined);
      setOpenStudio(next === "pro" ? id : undefined);
      setInvitationId(next === "inviti" || next === "savethedate" ? id : undefined);
      setClientId(undefined);
      setSearching(false);
      setMoreOpen(false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // Ogni passaggio di sezione o di scheda diventa un indirizzo vero nella cronologia.
  const pushPath = (next: Tab, id?: string) => {
    const url = pathFor(next, id);
    if (window.location.pathname !== url) window.history.pushState(null, "", url);
  };
  const openCustomer = (id: string | undefined) => {
    setOpenUser(id);
    pushPath("clienti", id);
  };
  const [searching, setSearching] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  async function reload() {
    const res = await fetch("/api/admin/catalog");
    if (res.ok) setCatalog((await res.json()) as Catalog);
  }
  async function reloadShopify() {
    const res = await fetch("/api/admin/shopify");
    if (res.ok) {
      const d = (await res.json()) as ShopifyState;
      setShopify({ configured: d.configured, demo: d.demo });
    }
  }
  useEffect(() => {
    void reload();
    void reloadShopify();
    // La vista degli eventi arriva anche dall'indirizzo (/admin/eventi?vista=pending), es. da un link della panoramica.
    const v = new URLSearchParams(window.location.search).get("vista");
    if (v) setEventView(v as View);
  }, []);
  // Numeri accanto alle voci del menu, aggiornati a ogni cambio di sezione.
  useEffect(() => {
    fetch("/api/admin/nav-counts").then((r) => (r.ok ? r.json() : null)).then((c) => c && setCounts(c)).catch(() => undefined);
  }, [tab]);

  // ⌘K / Ctrl+K apre la ricerca.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSearching(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go: Go = (next, target) => {
    if (next === "clienti") setOpenUser(target?.userId);
    if (next === "ordini") setOpenOrder(target?.orderId);
    if (next === "planner") setOpenPlanner(target?.plannerId);
    if (next === "album") setOpenAlbum(target?.albumId);
    if (next === "pro") setOpenStudio(target?.userId);
    if (next === "eventi") { setOpenEvent(target?.eventKey); setEventView(target?.view as View | undefined); }
    if (next === "savethedate") setInvitationId(target?.invitationId);
    if (next === "inviti") { setClientId(target?.userId); setInvitationId(target?.invitationId); }
    const id = next === "clienti" ? target?.userId : next === "inviti" || next === "savethedate" ? target?.invitationId : next === "ordini" ? target?.orderId
      : next === "planner" ? target?.plannerId : next === "album" ? target?.albumId : next === "eventi" ? target?.eventKey : undefined;
    pushPath(next, id);
    setTab(next);
    setSearching(false);
    setMoreOpen(false);
    window.scrollTo({ top: 0 });
  };

  const current = ALL.find((x) => x.id === tab);
  // Su una scheda (evento, cliente, ordine…) il titolo della sezione lascia il posto alla scheda.
  const detailOpen = Boolean((tab === "eventi" && openEvent) || (tab === "clienti" && openUser) || (tab === "ordini" && openOrder) || (tab === "planner" && openPlanner)
    || (tab === "album" && openAlbum) || (tab === "pro" && openStudio) || ((tab === "inviti" || tab === "savethedate") && invitationId));
  const needsShopify = shopify !== null && !shopify.configured && !shopify.demo;

  return (
    <CrumbCtx.Provider value={setCrumbs}>
    <main className="ac">
      <aside className="ac-side" aria-label={tt("Sezioni della console", "Console sections")}>
        <div className="ac-brand">
          <span className="ac-brand-mark" aria-hidden="true">B</span>
          <div>
            <strong>Bespoke Invite</strong>
            <small>Console</small>
          </div>
        </div>
        <button type="button" className="ac-search-btn" onClick={() => setSearching(true)}>
          <Search size={16} aria-hidden="true" />
          <span>{tt("Cerca clienti, ordini, inviti", "Search customers, orders, invitations")}</span>
          <kbd>⌘K</kbd>
        </button>
        {GROUPS.map((g, gi) => (
          <div key={gi} className="ac-navgroup">
            {g.title && <span className="ac-navlabel">{t(g.title)}</span>}
            {g.items.map((item) => {
              const Icon = ICON[item.id];
              return (
                <button key={item.id} type="button" className={tab === item.id ? "is-on" : ""} aria-current={tab === item.id ? "page" : undefined} onClick={() => go(item.id)}>
                  <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
                  <span>{t(item.label)}</span>
                  {item.id === "ordini" && counts.pending ? <em className="ac-badge is-warn">{tt(`${counts.pending} da attivare`, `${counts.pending} to activate`)}</em>
                    : counts[item.id] !== undefined && ["clienti", "inviti", "savethedate", "planner", "album"].includes(item.id) ? <em className="ac-count">{counts[item.id]}</em> : null}
                  {item.id === "shopify" && needsShopify && <i className="ac-dot" aria-label={tt("da completare", "to complete")} />}
                </button>
              );
            })}
          </div>
        ))}
      </aside>

      <section className="ac-main">
        <header className="ac-head">
          <nav className="ac-crumbs" aria-label={tt("Percorso", "Breadcrumb")}>
            {(() => { const g = GROUPS.find((x) => x.items.some((i) => i.id === tab)); return g?.title ? <><span>{t(g.title)}</span><span aria-hidden="true">/</span></> : null; })()}
            {detailOpen ? <>
              <button type="button" onClick={() => go(tab)}>{current ? t(current.label) : ""}</button>
              {(crumbs?.length ? crumbs : [{ label: tt("Scheda", "Details") }]).map((c, i, all) => (
                <span key={i} className="ac-crumb"><span aria-hidden="true">/</span>{c.go && i < all.length - 1 ? <button type="button" onClick={c.go}>{c.label}</button> : <b aria-current={i === all.length - 1 ? "page" : undefined}>{c.label}</b>}</span>
              ))}
            </> : <b>{current ? t(current.label) : ""}</b>}
          </nav>
          <div className="ac-headside">
            {shopify && (
              <button type="button" className={`ac-pill ${shopify.configured ? "is-ok" : shopify.demo ? "is-info" : "is-warn"}`} onClick={() => go("shopify")}>
                <i aria-hidden="true" />{shopify.configured ? tt("Shopify collegato", "Shopify connected") : shopify.demo ? tt("Demo: nessun pagamento reale", "Demo: no real payments") : tt("Shopify da collegare", "Shopify to connect")}
              </button>
            )}
          </div>
        </header>
        <div className="ac-title" hidden={detailOpen}>
          <h1>{current ? t(current.label) : ""}</h1>
          <p>{current ? t(current.hint) : ""}</p>
        </div>

        <div className="ac-body" key={tab}>
          {tab === "panoramica" && <AdminOverview go={go} />}
          {tab === "eventi" && <AdminEvents go={go} openKey={openEvent} initialView={eventView} onOpen={(key) => { setOpenEvent(key); pushPath("eventi", key); window.scrollTo({ top: 0 }); }} />}
          {tab === "ordini" && <AdminOrders go={go} openId={openOrder} onOpen={(id) => { setOpenOrder(id); pushPath("ordini", id); window.scrollTo({ top: 0 }); }} />}
          {tab === "clienti" && <AdminUsers openId={openUser} onOpen={openCustomer} onOpenInvitations={(id) => go("inviti", { userId: id })} onOpenStudio={(id) => { setOpenStudio(id); pushPath("pro", id); setTab("pro"); window.scrollTo({ top: 0 }); }} />}
          {tab === "inviti" && <AdminInvitations initialUser={clientId} onClearUser={() => setClientId(undefined)} initialOpen={invitationId} go={go} onOpenChange={(id) => { setInvitationId(id); pushPath("inviti", id); }} />}
          {tab === "savethedate" && <AdminInvitations key="std" tier="save_the_date" initialOpen={invitationId} go={go} onOpenChange={(id) => { setInvitationId(id); pushPath("savethedate", id); }} />}
          {tab === "album" && <AdminAlbums go={go} openId={openAlbum} onOpen={(id) => { setOpenAlbum(id); pushPath("album", id); window.scrollTo({ top: 0 }); }} />}
          {tab === "planner" && <AdminPlanners go={go} openId={openPlanner} onOpen={(id) => { setOpenPlanner(id); pushPath("planner", id); window.scrollTo({ top: 0 }); }} />}
          {tab === "pro" && <AdminPro go={go} openId={openStudio} onOpen={(id) => { setOpenStudio(id); pushPath("pro", id); window.scrollTo({ top: 0 }); }} />}
          {tab === "template" && (catalog ? <ThemesAdmin key="inv" catalog={{ ...catalog, themes: catalog.themes.filter((x) => x.manifest.kind !== "savethedate") }} onChanged={reload} /> : <p className="hint">{tt("Caricamento…", "Loading…")}</p>)}
          {tab === "template-std" && (catalog ? <ThemesAdmin key="std" kind="savethedate" catalog={{ ...catalog, themes: catalog.themes.filter((x) => x.manifest.kind === "savethedate") }} onChanged={reload} /> : <p className="hint">{tt("Caricamento…", "Loading…")}</p>)}
          {tab === "musica" && <MusicLibrary tracks={catalog?.music ?? []} onChange={reload} />}
          {tab === "file" && <AdminMedia go={go} />}
          {tab === "shopify" && <AdminShopify />}
          {tab === "email" && <AdminMail />}
          {tab === "assistente" && <AdminAssistant />}
        </div>
      </section>
      <nav className="pp-tabbar ac-tabbar" aria-label={tt("Sezioni della console", "Console sections")}>
        {MAIN_TABS.map((id) => {
          const item = ALL.find((x) => x.id === id)!;
          const Icon = ICON[id];
          return (
            <button key={id} type="button" className={`pp-tabbar-item${tab === id ? " is-on" : ""}`} aria-current={tab === id ? "page" : undefined} onClick={() => go(id)}>
              <Icon size={22} strokeWidth={1.6} aria-hidden="true" />
              <span>{t(item.label)}</span>
            </button>
          );
        })}
        <button type="button" className="pp-tabbar-item" onClick={() => setSearching(true)}>
          <Search size={22} strokeWidth={1.6} aria-hidden="true" />
          <span>{tt("Cerca", "Search")}</span>
        </button>
        <button type="button" className={`pp-tabbar-item${MORE_TABS.some((x) => x.id === tab) || moreOpen ? " is-on" : ""}`} aria-haspopup="dialog" aria-expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)}>
          <MoreHorizontal size={22} strokeWidth={1.6} aria-hidden="true" />
          <span>{(() => { const cur = MORE_TABS.find((x) => x.id === tab); return cur ? t(cur.label) : tt("Altro", "More"); })()}</span>
        </button>
      </nav>
      {moreOpen && (
        <div className="pp-sheet-backdrop ac-sheet" onClick={(e) => { if (e.target === e.currentTarget) setMoreOpen(false); }} onKeyDown={(e) => { if (e.key === "Escape") setMoreOpen(false); }}>
          <div className="pp-sheet" role="dialog" aria-modal="true" aria-label={tt("Altre sezioni", "More sections")}>
            <header className="pp-sheet-head">
              <strong>{tt("Altro", "More")}</strong>
              <button type="button" className="pp-sheet-close" aria-label={tt("Chiudi", "Close")} onClick={() => setMoreOpen(false)} autoFocus><X size={20} aria-hidden="true" /></button>
            </header>
            <div className="pp-sheet-grid">
              {MORE_TABS.map((item) => {
                const Icon = ICON[item.id];
                return (
                  <button key={item.id} type="button" className={`pp-sheet-item${tab === item.id ? " is-on" : ""}`} aria-current={tab === item.id ? "page" : undefined} onClick={() => go(item.id)}>
                    <Icon size={24} strokeWidth={1.5} aria-hidden="true" />
                    <span>{t(item.label)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {searching && <CommandPalette go={go} onClose={() => setSearching(false)} />}
      <AdminAgent />
      <DialogHost />
    </main>
    </CrumbCtx.Provider>
  );
}
