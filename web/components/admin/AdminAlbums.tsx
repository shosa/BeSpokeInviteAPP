"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ExternalLink, Infinity as InfinityIcon, Search } from "lucide-react";
import { useT } from "@/lib/lang";
import { fmtShort } from "./format";
import type { Go } from "./types";

type Row = {
  id: string; slug: string; url: string; title: string; event_date: string | null; photo_limit: number; uploads_open: boolean; guest_gallery: boolean; created_at: string;
  user_id: string; email: string; name: string; photos: number; guests: number; bytes: number; last_upload: string | null; invitation_id: string | null; planner_id: string | null;
};
const fmtBytes = (n: number) => (!n ? "—" : n < 1024 ** 3 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);

// Album fotografici dei clienti: foto, ospiti, spazio, tetto di foto (modificabile album per album, 0 = illimitato).
export function AdminAlbums({ go }: { go: Go }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const load = (query = q) => fetch(`/api/admin/albums${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ""}`).then((r) => (r.ok ? r.json() : [])).then(setRows).catch(() => setRows([]));
  useEffect(() => {
    const id = setTimeout(() => void load(q), 250);
    return () => clearTimeout(id);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  async function patch(r: Row, body: Record<string, unknown>, ok: string) {
    const res = await fetch(`/api/admin/albums/${r.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const out = (await res.json().catch(() => ({}))) as { error?: string; photoLimit?: number; uploadsOpen?: boolean };
    if (!res.ok) return toast.error(out.error ?? t("Operazione non riuscita", "Something went wrong"));
    setRows((list) => list?.map((x) => (x.id === r.id ? { ...x, photo_limit: out.photoLimit ?? x.photo_limit, uploads_open: out.uploadsOpen ?? x.uploads_open } : x)) ?? null);
    toast.success(ok);
  }
  function editLimit(r: Row) {
    const v = window.prompt(t("Tetto di foto per questo album (0 = illimitato):", "Photo limit for this album (0 = unlimited):"), String(r.photo_limit));
    if (v === null) return;
    const n = Number(v.trim());
    if (!Number.isInteger(n) || n < 0) return toast.error(t("Scrivi un numero intero, 0 per illimitato", "Write a whole number, 0 for unlimited"));
    void patch(r, { photoLimit: n }, n === 0 ? t("Album senza limiti di foto.", "Album with no photo limit.") : t(`Tetto portato a ${n} foto.`, `Limit set to ${n} photos.`));
  }

  return (
    <div className="dt-page">
      <div className="dt-bar">
        <span />
        <div className="dt-tools">
          <label className="dt-search"><Search size={14} aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Cerca evento, cliente o link…", "Search event, customer or link…")} aria-label={t("Cerca album", "Search albums")} /></label>
        </div>
      </div>
      <div className="dt-card">
        <div className="dt-count">{rows ? `${rows.length} album` : t("Caricamento…", "Loading…")}</div>
        {rows && rows.length === 0 ? <p className="dt-empty">{t("Nessun album fotografico.", "No photo albums.")}</p> : rows && (
          <table className="dt-table dt-albums">
            <thead>
              <tr>
                <th>{t("Evento", "Event")}</th>
                <th className="hide-sm">{t("Cliente", "Customer")}</th>
                <th className="c-num">{t("Foto", "Photos")}</th>
                <th className="c-num hide-sm">{t("Ospiti", "Guests")}</th>
                <th className="c-num hide-md">{t("Spazio", "Storage")}</th>
                <th className="c-st hide-sm">{t("Caricamento", "Uploads")}</th>
                <th className="c-date hide-md">{t("Creato", "Created")}</th>
                <th className="c-acts"><span className="sr-only">{t("Azioni", "Actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.title || t("Senza titolo", "Untitled")}</b><small>{[r.event_date, r.invitation_id ? t("collegato a un invito", "linked to an invitation") : r.planner_id ? t("collegato a un planner", "linked to a planner") : null].filter(Boolean).join(" · ") || "—"}</small></td>
                  <td className="hide-sm"><button type="button" className="dt-link" onClick={() => go("clienti", { userId: r.user_id })}>{r.name || r.email}</button></td>
                  <td className="c-num">
                    <button type="button" className="dt-link" title={t("Cambia il tetto di foto", "Change the photo limit")} onClick={() => editLimit(r)}>
                      {r.photos} / {r.photo_limit ? r.photo_limit : <InfinityIcon size={13} aria-label={t("illimitato", "unlimited")} />}
                    </button>
                  </td>
                  <td className="c-num hide-sm">{r.guests}</td>
                  <td className="c-num hide-md">{fmtBytes(r.bytes)}</td>
                  <td className="c-st hide-sm">
                    <button type="button" className="dt-link" onClick={() => patch(r, { uploadsOpen: !r.uploads_open }, r.uploads_open ? t("Caricamento chiuso.", "Uploads closed.") : t("Caricamento aperto.", "Uploads open."))}>
                      <span className={`dt-st is-${r.uploads_open ? "yes" : "muted"}`}>{r.uploads_open ? t("Aperto", "Open") : t("Chiuso", "Closed")}</span>
                    </button>
                  </td>
                  <td className="c-date hide-md">{fmtShort(r.created_at)}</td>
                  <td className="c-acts">
                    <a className="dt-ico is-primary" href={`/album/${r.id}`} target="_blank" rel="noopener" title={t("Apri il cruscotto", "Open the dashboard")} aria-label={t("Apri il cruscotto", "Open the dashboard")}><ExternalLink size={14} /></a>
                    <a className="dt-ico" href={r.url} target="_blank" rel="noopener" title={t("Pagina degli ospiti", "Guest page")} aria-label={t("Pagina degli ospiti", "Guest page")}>QR</a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
