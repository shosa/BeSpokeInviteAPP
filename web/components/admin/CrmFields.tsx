"use client";

import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Plus, X } from "lucide-react";
import { useT } from "@/lib/lang";

// Campi CRM del cliente, scritti dalla console: telefono, provenienza, etichette e note interne. Ogni campo si salva
// da solo quando si esce dal campo (o con Invio); le etichette appena si aggiungono o si tolgono.
export type Crm = { phone: string; source: string; notes: string; tags: string[] };

// Provenienze ed etichette già usate, per i suggerimenti: chieste una volta per pagina.
let optionsReq: Promise<{ sources: string[]; tags: string[] }> | null = null;
export function useCrmOptions() {
  const [opts, setOpts] = useState<{ sources: string[]; tags: string[] }>({ sources: [], tags: [] });
  useEffect(() => {
    optionsReq ??= fetch("/api/admin/events").then((r) => (r.ok ? r.json() : null)).then((d) => ({ sources: d?.sources ?? [], tags: d?.tags ?? [] })).catch(() => ({ sources: [], tags: [] }));
    void optionsReq.then(setOpts);
    const id = setTimeout(() => { optionsReq = null; }, 60_000);
    return () => clearTimeout(id);
  }, []);
  return opts;
}

export function CrmFields({ userId, initial, onSaved, show = ["phone", "source", "tags", "notes"], sources, allTags }: {
  userId: string; initial: Crm; onSaved?: (c: Crm) => void; show?: (keyof Crm)[]; sources?: string[]; allTags?: string[];
}) {
  const t = useT();
  const fallback = useCrmOptions();
  const srcList = sources ?? fallback.sources;
  const tagList = allTags ?? fallback.tags;
  const [c, setC] = useState<Crm>(initial);
  const [saved, setSaved] = useState<Crm>(initial);
  const [tag, setTag] = useState("");
  const uid = useId();
  useEffect(() => { setC(initial); setSaved(initial); }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(patch: Partial<Crm>) {
    const res = await fetch(`/api/admin/users/${userId}/crm`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
    const out = (await res.json().catch(() => ({}))) as { error?: string; crm?: Crm };
    if (!res.ok || !out.crm) return toast.error(out.error ?? t("Non salvato", "Not saved"));
    const next = { ...saved, ...out.crm, tags: out.crm.tags ?? [] };
    setSaved(next);
    const crm = out.crm;
    setC((x) => ({ ...x, ...(patch.phone !== undefined ? { phone: crm.phone } : {}), ...(patch.tags ? { tags: crm.tags } : {}) }));
    onSaved?.(next);
    toast.success(t("Salvato", "Saved"));
  }
  const blur = (k: "phone" | "source" | "notes") => () => { if (c[k] !== saved[k]) void save({ [k]: c[k] }); };
  const enter = (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); };
  const addTag = (raw: string) => {
    const v = raw.trim();
    setTag("");
    if (!v || c.tags.some((x) => x.toLowerCase() === v.toLowerCase())) return;
    void save({ tags: [...c.tags, v] });
  };

  return (
    <dl className="crm">
      {show.includes("phone") && (
        <div><dt><label htmlFor={`${uid}-ph`}>{t("Telefono", "Phone")}</label></dt>
          <dd><input id={`${uid}-ph`} className="crm-in" type="tel" value={c.phone} placeholder={t("Aggiungi", "Add")} onChange={(e) => setC({ ...c, phone: e.target.value })} onBlur={blur("phone")} onKeyDown={enter} maxLength={40} />
            {c.phone && <a className="crm-call" href={`tel:${c.phone.replace(/[^0-9+]/g, "")}`}>{t("Chiama", "Call")}</a>}</dd></div>
      )}
      {show.includes("source") && (
        <div><dt><label htmlFor={`${uid}-src`}>{t("Provenienza", "Source")}</label></dt>
          <dd><input id={`${uid}-src`} className="crm-in" list={`${uid}-srcs`} value={c.source} placeholder={t("Es. Instagram, passaparola…", "E.g. Instagram, word of mouth…")} onChange={(e) => setC({ ...c, source: e.target.value })} onBlur={blur("source")} onKeyDown={enter} maxLength={80} />
            <datalist id={`${uid}-srcs`}>{[...new Set(["Instagram", "Facebook", "TikTok", "Google", "Passaparola", "Wedding planner", "Fiera", ...srcList])].map((s) => <option key={s} value={s} />)}</datalist></dd></div>
      )}
      {show.includes("tags") && (
        <div><dt><label htmlFor={`${uid}-tag`}>{t("Etichette", "Tags")}</label></dt>
          <dd className="crm-tags">
            {c.tags.map((x) => (
              <span key={x} className="crm-tag">{x}<button type="button" aria-label={t(`Togli ${x}`, `Remove ${x}`)} onClick={() => void save({ tags: c.tags.filter((y) => y !== x) })}><X size={11} aria-hidden="true" /></button></span>
            ))}
            <span className="crm-add">
              <Plus size={12} aria-hidden="true" />
              <input id={`${uid}-tag`} list={`${uid}-tags`} value={tag} placeholder={t("Etichetta", "Tag")} maxLength={30}
                onChange={(e) => setTag(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTag(tag); } }} onBlur={() => tag.trim() && addTag(tag)} />
              <datalist id={`${uid}-tags`}>{tagList.filter((x) => !c.tags.includes(x)).map((x) => <option key={x} value={x} />)}</datalist>
            </span>
          </dd></div>
      )}
      {show.includes("notes") && (
        <div className="crm-notes"><dt><label htmlFor={`${uid}-n`}>{t("Note interne", "Internal notes")}</label></dt>
          <dd><textarea id={`${uid}-n`} className="crm-in" rows={3} value={c.notes} placeholder={t("Visibili solo in console", "Visible only in the console")} onChange={(e) => setC({ ...c, notes: e.target.value })} onBlur={blur("notes")} maxLength={4000} /></dd></div>
      )}
    </dl>
  );
}
