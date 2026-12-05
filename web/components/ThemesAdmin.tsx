"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { askConfirm } from "./admin/dialog";
import { EVENT_TYPES, categoryEventType, type Catalog, type EventType, type TemplateCategory } from "@inviteme/shared";
import { LibraryIcon, PlannerIconPicker } from "./planner/PlannerIcon";
import { ViewSwitch, useViewMode } from "./admin/ViewSwitch";
import { Eye, Trash2, Upload } from "lucide-react";
import { Switch } from "./ui/Switch";
import { useLang } from "@/lib/lang";
import { themeCopy } from "@/lib/catalogCopy";
import { ThemeLivePreview } from "./ThemeLivePreview";

// Template: cartelle in themes/<id>/. Qui si attivano o disattivano, si caricano da ZIP e si eliminano.
// Ogni template è mostrato come nel carosello del cliente: la busta chiusa (immagine statica) dentro un telefono.
// L'invito completo si apre con «Apri anteprima».
// Un tema caricato nasce disattivato: si controlla con l'anteprima e poi si attiva.
type UploadError = { error?: string; details?: string[]; code?: string };
// Salute di un template (GET /api/admin/themes/health): pubblicazione, tempi, visite, risposte, cambi di template.
type Health = { n: number; published: number; days: number | null; views: number | null; rsvps: number | null; out: number; in: number };
// Da guardare: scelto almeno 2 volte e pubblicato meno della metà delle volte, oppure lasciato per un altro template.
const needsLook = (h?: Health) => !!h && ((h.n >= 2 && h.published / h.n < 0.5) || h.out > 0);

// kind="savethedate": la stessa gestione per i template Save the date (la console li mostra in una voce a sé).
export function ThemesAdmin({ catalog, onChanged, kind = "invitation" }: { catalog: Catalog; onChanged: () => void; kind?: "invitation" | "savethedate" }) {
  const lang = useLang();
  const t = (it: string, en: string) => (lang === "en" ? en : it);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ title: string; details: string[] } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [usage, setUsage] = useState<Record<string, number>>({});
  const [health, setHealth] = useState<Record<string, Health>>({});
  const [view, setView] = useState<"tutti" | "scelti" | "mai" | "off" | "premium" | "guardare">("tutti");
  const [mode, setMode] = useViewMode(kind === "savethedate" ? "template-std" : "template");
  const [cat, setCat] = useState<string>(""); // filtro per categoria: "" tutte, "-" senza categoria
  useEffect(() => {
    fetch("/api/admin/themes/usage").then((r) => (r.ok ? r.json() : {})).then(setUsage).catch(() => setUsage({}));
    fetch("/api/admin/themes/health").then((r) => (r.ok ? r.json() : {})).then(setHealth).catch(() => setHealth({}));
  }, [catalog]);
  // Ordine: i più usati in alto; i disattivati (spesso appena caricati) in cima nella loro vista.
  const shown = useMemo(() => {
    // I template appena caricati (non ancora modificati) stanno in cima, poi i più usati.
    const list = [...catalog.themes].sort((a, b) => Number(!!b.isNew) - Number(!!a.isNew) || (usage[b.manifest.id] ?? 0) - (usage[a.manifest.id] ?? 0));
    const byCat = cat === "-" ? list.filter((x) => x.categories.length === 0) : cat ? list.filter((x) => x.categories.includes(cat)) : list;
    if (view === "scelti") return byCat.filter((x) => (usage[x.manifest.id] ?? 0) > 0);
    if (view === "mai") return byCat.filter((x) => !usage[x.manifest.id]);
    if (view === "off") return byCat.filter((x) => !x.enabled);
    if (view === "premium") return byCat.filter((x) => x.premium);
    if (view === "guardare") return byCat.filter((x) => needsLook(health[x.manifest.id])).sort((a, b) => (health[b.manifest.id]?.out ?? 0) - (health[a.manifest.id]?.out ?? 0));
    return byCat;
  }, [catalog, usage, view, cat, health]);
  const lookCount = catalog.themes.filter((x) => needsLook(health[x.manifest.id])).length;
  const std = kind === "savethedate";
  const fmt1 = (v: number) => v.toLocaleString(lang === "en" ? "en-GB" : "it-IT", { maximumFractionDigits: 1 });
  const never = catalog.themes.filter((x) => !usage[x.manifest.id]).length;
  const off = catalog.themes.filter((x) => !x.enabled).length;
  const premiumCount = catalog.themes.filter((x) => x.premium).length;

  // Premium: escluso dall'invito base (il cliente lo vede con il lucchetto).
  async function setPremium(id: string, premium: boolean) {
    const res = await fetch(`/api/admin/themes/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ premium }) });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return toast.error(data.error ?? t("Modifica non riuscita", "Change failed"));
    onChanged();
  }

  // Aggiunge o toglie una categoria a un template.
  async function toggleCategory(id: string, current: string[], key: string) {
    const categories = current.includes(key) ? current.filter((x) => x !== key) : [...current, key];
    const res = await fetch(`/api/admin/themes/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ categories }) });
    if (!res.ok) return toast.error(t("Categoria non salvata", "Category not saved"));
    onChanged();
  }

  async function setEnabled(id: string, enabled: boolean) {
    const res = await fetch(`/api/admin/themes/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return toast.error(data.error ?? t("Modifica non riuscita", "Change failed"));
    onChanged();
  }

  async function remove(id: string, name: string) {
    if (!(await askConfirm({ title: t(`Eliminare il template «${name}»?`, `Delete the «${name}» template?`), message: t(`La cartella themes/${id} viene cancellata dal server.`, `The themes/${id} folder is removed from the server.`), confirmLabel: t("Elimina", "Delete"), danger: true }))) return;
    const res = await fetch(`/api/admin/themes/${id}`, { method: "DELETE" });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return toast.error(data.error ?? t("Eliminazione non riuscita", "Delete failed"));
    toast.success(t(`Template «${name}» eliminato`, `Template «${name}» deleted`));
    onChanged();
  }

  async function upload(file: File, replace = false) {
    setBusy(true);
    setProblem(null);
    setNotice(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch(`/api/admin/themes/upload${replace ? "?replace=1" : ""}`, { method: "POST", body });
      const data = (await res.json().catch(() => ({}))) as UploadError & { id?: string; name?: string; replaced?: boolean; warnings?: string[] };
      if (res.status === 409 && data.code === "exists") {
        setBusy(false);
        if (await askConfirm({ title: t("Sostituire il template?", "Replace the template?"), message: `${data.error}. ${t("Gli inviti che lo usano vedranno subito la versione nuova.", "Invitations using it will see the new version straight away.")}`, confirmLabel: t("Sostituisci", "Replace") })) return upload(file, true);
        return;
      }
      if (!res.ok) {
        setProblem({ title: data.error ?? t("Caricamento non riuscito", "Upload failed"), details: data.details ?? [] });
        return;
      }
      setNotice(
        data.replaced
          ? t(`Template «${data.name}» sostituito.`, `Template «${data.name}» replaced.`)
          : t(`Template «${data.name}» caricato (disattivato).`, `Template «${data.name}» uploaded (disabled).`),
      );
      if (data.warnings?.length) setProblem({ title: t("Caricato, con qualche avviso", "Uploaded, with some warnings"), details: data.warnings });
      onChanged();
    } catch {
      setProblem({ title: t("Caricamento non riuscito: controlla la connessione e riprova", "Upload failed: check your connection and try again"), details: [] });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <>
      {(notice || problem) && (
        <section className="tpl-upload" aria-live="polite">
          {notice && <p className="form-notice" role="status">{notice}</p>}
          {problem && (
            <div className="tpl-upload-errors" role="alert">
              <strong>{problem.title}</strong>
              {problem.details.length > 0 && <ul>{problem.details.map((d) => <li key={d}>{d}</li>)}</ul>}
            </div>
          )}
        </section>
      )}

      <CategoryManager categories={catalog.categories} counts={Object.fromEntries(catalog.categories.map((c) => [c.id, catalog.themes.filter((x) => x.categories.includes(c.id)).length]))} onSaved={onChanged} />

      <div className="tpl-filters tpl-cat-filter" role="group" aria-label={t("Categoria", "Category")}>
        {[{ id: "", label: t("Tutte le categorie", "All categories"), icon: null as string | null }, ...catalog.categories.map((c) => ({ id: c.id, label: lang === "en" ? c.nameEn : c.name, icon: c.icon as string | null })), { id: "-", label: t("Senza categoria", "No category"), icon: null }].map((c) => (
          <button key={c.id || "all"} type="button" className={cat === c.id ? "is-on" : ""} aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>
            {c.icon && <LibraryIcon icon={c.icon} size={15} />}{c.label}
            <b>{c.id === "" ? catalog.themes.length : c.id === "-" ? catalog.themes.filter((x) => x.categories.length === 0).length : catalog.themes.filter((x) => x.categories.includes(c.id)).length}</b>
          </button>
        ))}
      </div>

      <div className="tpl-bar">
        <div className="tpl-filters" role="group" aria-label={t("Filtri", "Filters")}>
        {([["tutti", t("Tutti", "All"), catalog.themes.length], ["scelti", t("Scelti dai clienti", "Chosen by customers"), catalog.themes.length - never], ["mai", t("Mai scelti", "Never chosen"), never], ["off", t("Disattivati", "Disabled"), off], ["premium", "Premium", premiumCount], ["guardare", t("Da guardare", "Worth a look"), lookCount]] as const).map(([v, label, n]) => (
          <button key={v} type="button" className={view === v ? "is-on" : ""} aria-pressed={view === v} onClick={() => setView(v)}>{label}<b>{n}</b></button>
        ))}
        </div>
        <div className="tpl-bar-tools">
          <ViewSwitch mode={mode} onChange={setMode} />
          <label className={`dt-btn is-primary tpl-zip${busy ? " is-busy" : ""}`} aria-disabled={busy}>
            <Upload size={14} aria-hidden="true" />{busy ? t("Installo…", "Installing…") : t("Carica ZIP", "Upload ZIP")}
            <input ref={input} type="file" accept=".zip,application/zip" disabled={busy} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
          </label>
        </div>
      </div>

      {mode === "rows" ? (
        <div className="dt-card">
          <div className="ev-scroll">
            <table className="dt-table tpl-rows">
              <thead>
                <tr>
                  <th className="c-thumb" aria-label={t("Anteprima", "Preview")} />
                  <th>{t("Template", "Template")}</th>
                  <th className="c-num">{t("Inviti", "Invitations")}</th>
                  <th className="c-num" title={t("Inviti arrivati alla pubblicazione", "Invitations that got published")}>{t("Online", "Live")}</th>
                  <th className="c-num hide-sm" title={t("Giorni dall'attivazione alla prima pubblicazione (mediana)", "Days from activation to first publish (median)")}>{t("Giorni", "Days")}</th>
                  <th className="c-num hide-sm" title={t("Visite medie degli inviti online", "Average visits of live invitations")}>{t("Visite", "Visits")}</th>
                  {!std && <th className="c-num hide-sm" title={t("Risposte RSVP medie degli inviti online", "Average RSVP replies of live invitations")}>{t("Risposte", "Replies")}</th>}
                  <th className="c-num" title={t("Cambi di template: lasciato per un altro / scelto al posto di un altro", "Template changes: left for another / picked instead of another")}>{t("Cambi", "Changes")}</th>
                  <th className="hide-sm">{t("Categorie", "Categories")}</th>
                  <th className="hide-md">{t("Caratteristiche", "Features")}</th>
                  <th className="c-sw">{t("Attivo", "Active")}</th>
                  <th className="c-sw">Premium</th>
                  <th className="c-acts" aria-label={t("Azioni", "Actions")} />
                </tr>
              </thead>
              <tbody>
                {shown.map((th) => {
                  const m = th.manifest;
                  return (
                    <tr key={m.id} className={[th.enabled ? "" : "is-off", th.isNew ? "is-new" : ""].filter(Boolean).join(" ") || undefined}>
                      <td className="c-thumb"><span className="tpl-mini" style={{ background: m.themeColor }}>{m.kind === "savethedate" ? null : m.envelope?.poster && <img src={`/api/themes/${encodeURIComponent(m.id)}/cover.jpg`} alt="" loading="lazy" decoding="async" />}</span></td>
                      <td><b>{themeCopy(m, lang)}{th.isNew && <span className="tpl-new">{t("Nuovo", "New")}</span>}</b><small>{m.id}</small></td>
                      <td className="c-num">{usage[m.id] ?? 0}</td>
                      {(() => {
                        const h = health[m.id];
                        const none = <span className="tpl-dash">—</span>;
                        return (<>
                          <td className="c-num">{h?.n ? <span className={h.n >= 2 && h.published / h.n < 0.5 ? "tpl-low" : undefined}>{h.published} {t("su", "of")} {h.n}</span> : none}</td>
                          <td className="c-num hide-sm">{h?.days != null ? fmt1(h.days) : none}</td>
                          <td className="c-num hide-sm">{h?.views != null ? Math.round(h.views).toLocaleString(lang === "en" ? "en-GB" : "it-IT") : none}</td>
                          {!std && <td className="c-num hide-sm">{h?.rsvps != null ? fmt1(h.rsvps) : none}</td>}
                          <td className="c-num">{h && (h.out || h.in) ? <span className="tpl-moves">{h.out ? <em className="is-out" title={t("Lasciato per un altro template", "Left for another template")}>−{h.out}</em> : null}{h.in ? <em className="is-in" title={t("Scelto al posto di un altro template", "Picked instead of another template")}>+{h.in}</em> : null}</span> : none}</td>
                        </>);
                      })()}
                      <td className="hide-sm">
                        <details className="tpl-cats-wrap is-row">
                          <summary>{th.categories.length ? catalog.categories.filter((c) => th.categories.includes(c.id)).map((c) => (lang === "en" ? c.nameEn : c.name)).join(", ") : t("nessuna", "none")}</summary>
                          <div className="tpl-cats" role="group" aria-label={t("Categorie", "Categories")}>
                            {catalog.categories.map((c) => {
                              const on = th.categories.includes(c.id);
                              return <button key={c.id} type="button" className={`tpl-cat${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => toggleCategory(m.id, th.categories, c.id)}><LibraryIcon icon={c.icon} size={14} /><span>{lang === "en" ? c.nameEn : c.name}</span></button>;
                            })}
                          </div>
                        </details>
                      </td>
                      <td className="hide-md"><span className="tpl-tags is-row">{m.kind === "savethedate" && <span>Save the date</span>}{m.envelope && <span>{t("Busta-video", "Video envelope")}</span>}{m.backgroundVideo && <span>{t("Video di sfondo", "Background video")}</span>}</span></td>
                      <td className="c-sw"><Switch checked={th.enabled} onChange={(v) => setEnabled(m.id, v)} label="" ariaLabel={t("Attivo", "Active")} /></td>
                      <td className="c-sw"><Switch checked={th.premium} onChange={(v) => setPremium(m.id, v)} label="" ariaLabel={t("Template Premium: escluso dall'invito base", "Premium template: not in the basic invitation")} /></td>
                      <td className="c-acts">
                        <a className="dt-ico" href={`/api/themes/${m.id}/anteprima`} target="_blank" rel="noreferrer" title={t("Anteprima", "Preview")} aria-label={t("Anteprima", "Preview")}><Eye size={15} aria-hidden="true" /></a>
                        <button type="button" className="dt-ico is-danger" title={t("Elimina", "Delete")} aria-label={t("Elimina", "Delete")} onClick={() => remove(m.id, themeCopy(m, lang))}><Trash2 size={15} aria-hidden="true" /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
      <div className="tpl-admin-grid">
        {shown.map((th) => {
          const m = th.manifest;
          return (
            <article key={m.id} className={`tpl-admin-card${th.enabled ? "" : " is-off"}${th.isNew ? " is-new" : ""}`}>
              <div className="tpl-phone">
                <div className="tpl-screen" style={{ background: m.themeColor }}>
                  {/* Save the date: niente busta, si vede la pagina vera dal vivo (anche se il template è disattivato). */}
                  {m.kind === "savethedate" ? <ThemeLivePreview themeId={m.id} lang={lang === "en" ? "en" : "it"} /> : m.envelope?.poster && <img src={`/api/themes/${encodeURIComponent(m.id)}/cover.jpg`} alt="" width={480} height={853} loading="lazy" decoding="async" draggable={false} />}
                </div>
              </div>
              <h3>{themeCopy(m, lang)}{th.isNew && <span className="tpl-new">{t("Nuovo", "New")}</span>}</h3>
              <small className="hint">{lang === "en" ? m.name : m.nameEn} · {(() => { const n = usage[m.id] ?? 0; const h = health[m.id]; return n === 0 ? t("mai scelto", "never chosen") : t(`${n} ${n === 1 ? "invito" : "inviti"}, ${h?.published ?? 0} online`, `${n} ${n === 1 ? "invitation" : "invitations"}, ${h?.published ?? 0} live`); })()}</small>
              <div className="tpl-tags"><span>IT · EN</span>{m.kind === "savethedate" && <span>Save the date</span>}{m.envelope && <span>{t("Busta-video", "Video envelope")}</span>}{m.backgroundVideo && <span>{t("Video di sfondo", "Background video")}</span>}{!th.enabled && <span className="is-off">{t("Disattivato", "Disabled")}</span>}</div>
              {/* Categorie del template: un tocco aggiunge o toglie. */}
              <details className="tpl-cats-wrap">
              <summary>{t("Categorie", "Categories")}: {th.categories.length ? catalog.categories.filter((c) => th.categories.includes(c.id)).map((c) => (lang === "en" ? c.nameEn : c.name)).join(", ") : t("nessuna", "none")}</summary>
              <div className="tpl-cats" role="group" aria-label={t("Categorie", "Categories")}>
                {catalog.categories.map((c) => {
                  const on = th.categories.includes(c.id);
                  return (
                    <button key={c.id} type="button" className={`tpl-cat${on ? " is-on" : ""}`} aria-pressed={on} title={lang === "en" ? c.nameEn : c.name} onClick={() => toggleCategory(m.id, th.categories, c.id)}>
                      <LibraryIcon icon={c.icon} size={14} /><span>{lang === "en" ? c.nameEn : c.name}</span>
                    </button>
                  );
                })}
              </div>
              </details>
              <a className="btn outline small" href={`/api/themes/${m.id}/anteprima`} target="_blank" rel="noreferrer">{t("Apri anteprima", "Open preview")}</a>
              <Switch checked={th.enabled} onChange={(v) => setEnabled(m.id, v)} label={th.enabled ? t("Attivo", "Active") : t("Disattivato", "Disabled")} />
              {/* Interruttore fisso «Premium»: acceso = escluso dall'invito base. */}
              <Switch checked={th.premium} onChange={(v) => setPremium(m.id, v)} label="Premium" ariaLabel={t("Template Premium: escluso dall'invito base", "Premium template: not in the basic invitation")} />
              <button type="button" className="link tpl-admin-del" onClick={() => remove(m.id, themeCopy(m, lang))}>{t("Elimina", "Delete")}</button>
            </article>
          );
        })}
      </div>
      )}
    </>
  );
}

// Categorie dei template: nome in italiano e in inglese, icona dalla libreria, ordine. Si salva tutto insieme.
type Draft = TemplateCategory & { key: string };
function CategoryManager({ categories, counts, onSaved }: { categories: TemplateCategory[]; counts: Record<string, number>; onSaved: () => void }) {
  const lang = useLang();
  const t = (it: string, en: string) => (lang === "en" ? en : it);
  const fresh = () => categories.map((c) => ({ ...c, key: c.id }));
  const [rows, setRows] = useState<Draft[]>(fresh);
  const [iconFor, setIconFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRows(fresh()), [categories]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(rows.map(({ key: _k, ...r }) => r)) !== JSON.stringify(categories);
  const set = (key: string, patch: Partial<Draft>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const move = (i: number, d: number) => setRows((list) => { const n = [...list]; const j = i + d; if (j < 0 || j >= n.length) return list; [n[i], n[j]] = [n[j], n[i]]; return n; });

  async function save() {
    if (rows.some((r) => !r.name.trim())) return toast.error(t("Ogni categoria ha bisogno di un nome", "Every category needs a name"));
    setBusy(true);
    const res = await fetch("/api/admin/categories", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ categories: rows.map(({ key: _k, ...r }) => r) }) });
    setBusy(false);
    if (!res.ok) return toast.error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? t("Categorie non salvate", "Categories not saved"));
    toast.success(t("Categorie salvate", "Categories saved"));
    setIconFor(null);
    setOpen(false);
    onSaved();
  }

  const [open, setOpen] = useState(false);
  const closeEditor = async () => { if (dirty && !(await askConfirm({ title: t("Chiudere senza salvare?", "Close without saving?"), message: t("Le modifiche alle categorie vanno perse.", "Your category changes are lost."), confirmLabel: t("Chiudi senza salvare", "Close without saving"), danger: true }))) return; setRows(fresh()); setIconFor(null); setOpen(false); };

  // Nella pagina: una riga compatta con le categorie; l'editor completo si apre in una finestra.
  if (!open) return (
    <section className="tpl-catbar" aria-label={t("Categorie", "Categories")}>
      <span className="tpl-catbar-k">{t("Categorie", "Categories")}</span>
      <div className="tpl-catbar-list">
        {categories.map((c) => <span key={c.id} className="tpl-catbar-chip"><LibraryIcon icon={c.icon} size={15} />{lang === "en" ? c.nameEn : c.name}<b>{counts[c.id] ?? 0}</b></span>)}
        {categories.length === 0 && <span className="hint">{t("Nessuna categoria", "No categories")}</span>}
      </div>
      <button type="button" className="btn outline small" onClick={() => setOpen(true)}>{t("Modifica categorie", "Edit categories")}</button>
    </section>
  );

  return (
    <div className="demo-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) closeEditor(); }}>
    <section className="demo-modal tpl-catman" role="dialog" aria-modal="true" aria-labelledby="tpl-catman-t">
      <div className="tpl-catman-head">
        <div>
          <h3 id="tpl-catman-t">{t("Categorie", "Categories")}</h3>
        </div>
        <button type="button" className="demo-close" aria-label={t("Chiudi", "Close")} onClick={closeEditor}>×</button>
      </div>
      <div className="tpl-catman-acts">
          <button type="button" className="btn outline small" onClick={() => { const key = `new-${Date.now()}`; setRows((l) => [...l, { key, id: "", name: "", nameEn: "", icon: "sparkles" } as Draft]); setIconFor(key); }}>{t("Aggiungi categoria", "Add category")}</button>
          <button type="button" className="btn solid small" disabled={!dirty || busy} onClick={save}>{busy ? t("Salvo…", "Saving…") : t("Salva categorie", "Save categories")}</button>
        </div>
      <ul className="tpl-catman-list">
        {rows.map((r, i) => (
          <li key={r.key} className="tpl-catman-row">
            <div className="tpl-catman-main">
              <button type="button" className={`tpl-catman-ico${iconFor === r.key ? " is-on" : ""}`} onClick={() => setIconFor(iconFor === r.key ? null : r.key)} aria-label={t("Cambia icona", "Change icon")} title={t("Cambia icona", "Change icon")}><LibraryIcon icon={r.icon} size={20} /></button>
              <input value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} placeholder={t("Nome (italiano)", "Name (Italian)")} maxLength={40} aria-label={t("Nome in italiano", "Italian name")} />
              <input value={r.nameEn} onChange={(e) => set(r.key, { nameEn: e.target.value })} placeholder={t("Nome (inglese)", "Name (English)")} maxLength={40} aria-label={t("Nome in inglese", "English name")} />
              <span className="tpl-catman-n">{r.id ? t(`${counts[r.id] ?? 0} template`, `${counts[r.id] ?? 0} templates`) : t("nuova", "new")}</span>
              <div className="tpl-catman-order">
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={t("Sposta su", "Move up")}>↑</button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === rows.length - 1} aria-label={t("Sposta giù", "Move down")}>↓</button>
              </div>
              <button type="button" className="link tpl-catman-del" onClick={async () => { if (!r.id || await askConfirm({ title: t(`Eliminare la categoria «${r.name}»?`, `Delete the category «${r.nameEn || r.name}»?`), message: t("I template restano, perdono solo questa categoria. Diventa definitivo quando salvi le categorie.", "Templates stay, they only lose this category. It becomes final when you save the categories."), confirmLabel: t("Elimina", "Delete"), danger: true })) setRows((l) => l.filter((x) => x.key !== r.key)); }}>{t("Elimina", "Delete")}</button>
            </div>
            <label className="tpl-catman-kind">
              <span>{t("Esempi come", "Examples as")}</span>
              <select value={r.eventType ?? ""} onChange={(e) => set(r.key, { eventType: (e.target.value || undefined) as EventType | undefined })}>
                <option value="">{(() => { const g = categoryEventType({ id: r.id, name: r.name }); const x = EVENT_TYPES.find((e) => e.id === g); return x ? t(`Automatico: ${x.label}`, `Automatic: ${x.labelEn}`) : t("Automatico: matrimonio", "Automatic: wedding"); })()}</option>
                {EVENT_TYPES.map((x) => <option key={x.id} value={x.id}>{lang === "en" ? x.labelEn : x.label}</option>)}
              </select>
            </label>
            {iconFor === r.key && <PlannerIconPicker value={r.icon} lang={lang === "en" ? "en" : "it"} label={t("Icona della categoria", "Category icon")} onChange={(icon) => set(r.key, { icon })} />}
          </li>
        ))}
        {rows.length === 0 && <li className="hint">{t("Nessuna categoria", "No categories")}</li>}
      </ul>
      {dirty && <p className="hint tpl-catman-dirty">{t("Modifiche non salvate", "Unsaved changes")}</p>}
    </section>
    </div>
  );
}
