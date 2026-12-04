"use client";

import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { MusicTrack } from "@inviteme/shared";
import { Switch } from "../ui/Switch";
import { useT } from "@/lib/lang";
import { askConfirm } from "./dialog";

export function MusicLibrary({ tracks, onChange }: { tracks: MusicTrack[]; onChange: () => void }) {
  const tr = useT();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [rights, setRights] = useState(false);
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState<(MusicTrack & { created_at?: string })[]>([]);
  const load = () => fetch("/api/admin/music").then((r) => (r.ok ? r.json() : [])).then(setAll).catch(() => setAll([]));
  useEffect(() => {
    load();
  }, []);

  async function upload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!rights) return setMsg({ kind: "err", text: tr("Conferma di avere i diritti del brano per caricarlo.", "Confirm that you hold the rights to the track to upload it.") });
    const form = e.currentTarget;
    const data = new FormData(form);
    data.set("rights", rights ? "true" : "false");
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/admin/music", { method: "POST", body: data });
    const out = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) return setMsg({ kind: "err", text: out.error ?? tr("Caricamento non riuscito", "Upload failed") });
    setMsg({ kind: "ok", text: tr("Brano caricato nella libreria.", "Track uploaded to the library.") });
    form.reset();
    setRights(false);
    load();
    onChange();
  }
  async function toggle(id: string, enabled: boolean) {
    await fetch(`/api/admin/music/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) });
    load();
    onChange();
  }
  async function remove(id: string) {
    if (!(await askConfirm({ title: tr("Eliminare questo brano?", "Delete this track?"), message: tr("Esce dalla libreria e gli inviti che lo usano smetteranno di riprodurlo.", "It leaves the library and invitations using it will stop playing it."), confirmLabel: tr("Elimina", "Delete"), danger: true }))) return;
    await fetch(`/api/admin/music/${id}`, { method: "DELETE" });
    load();
    onChange();
  }

  return (
    <div className="dt-page mus">
      <div className="ev-filters">
        <span className="dt-muted">{all.length === 1 ? tr("1 brano", "1 track") : tr(`${all.length} brani`, `${all.length} tracks`)}</span>
        <button type="button" className="dt-btn is-primary ev-sort" onClick={() => setAdding((v) => !v)}><Plus size={14} aria-hidden="true" />{tr("Carica brano", "Upload track")}</button>
      </div>

      {adding && (
        <section className="dt-card">
          <h3 className="dt-h">{tr("Nuovo brano", "New track")}<i>MP3 · M4A · OGG · 15 MB</i></h3>
          <form className="mus-form" onSubmit={upload}>
            <div className="mus-grid">
              <label className="apro-f">{tr("File audio", "Audio file")}<input className="dt-select mus-file" type="file" name="file" accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg" required /></label>
              <label className="apro-f">{tr("Titolo", "Title")}<input className="dt-select" name="title" maxLength={120} required /></label>
              <label className="apro-f">{tr("Artista", "Artist")}<input className="dt-select" name="artist" maxLength={120} /></label>
              <label className="apro-f">{tr("Licenza o fonte", "Licence or source")}<input className="dt-select" name="license" maxLength={300} placeholder={tr("Es. Epidemic Sound, 12/03/2026", "E.g. Epidemic Sound, 12/03/2026")} /></label>
            </div>
            <label className="cu2-check"><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} />{tr("Ho i diritti di questo brano", "I hold the rights to this track")}</label>
            <div className="mus-acts">
              <button type="submit" className="dt-btn is-primary" disabled={busy}>{busy ? tr("Caricamento…", "Uploading…") : tr("Carica", "Upload")}</button>
              <button type="button" className="dt-btn" onClick={() => { setAdding(false); setMsg(null); }}>{tr("Chiudi", "Close")}</button>
              {msg && <span className={msg.kind === "ok" ? "mus-ok" : "mus-err"} role="status">{msg.text}</span>}
            </div>
          </form>
        </section>
      )}

      <div className="dt-card">
        {all.length === 0 ? <p className="dt-empty">{tr("Nessun brano.", "No tracks.")}</p> : (
          <div className="ev-scroll">
            <table className="dt-table mus-table">
              <thead><tr><th>{tr("Brano", "Track")}</th><th className="c-play">{tr("Ascolta", "Listen")}</th><th className="hide-sm">{tr("Licenza", "Licence")}</th><th className="c-sw">{tr("Visibile", "Visible")}</th><th className="c-acts" aria-label={tr("Azioni", "Actions")} /></tr></thead>
              <tbody>
                {all.map((t) => (
                  <tr key={t.id} className={t.enabled ? "" : "is-off"}>
                    <td><b>{t.title}</b>{t.artist ? <small>{t.artist}</small> : null}</td>
                    <td className="c-play"><audio controls preload="none" src={t.url} /></td>
                    <td className="hide-sm"><span className="dt-muted">{t.license || "—"}</span></td>
                    <td className="c-sw"><Switch checked={t.enabled} onChange={(v) => toggle(t.id, v)} ariaLabel={`${tr("Visibile", "Visible")}: ${t.title}`} /></td>
                    <td className="c-acts"><button type="button" className="dt-ico is-danger" title={tr("Elimina", "Delete")} aria-label={tr("Elimina", "Delete")} onClick={() => remove(t.id)}><Trash2 size={15} aria-hidden="true" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
