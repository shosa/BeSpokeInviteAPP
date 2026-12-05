// Copertina predefinita dell'album, una per tipo di evento: una piccola scena illustrata in SVG, disegnata qui (niente
// file da caricare). La usano la pagina degli ospiti e il cruscotto finché gli sposi non scelgono una foto loro.
// Il contenuto è fisso (nessun dato dell'utente entra nell'SVG).

type Pal = [string, string, string]; // cielo in alto, cielo in basso, inchiostro delle figure
const SCENES: Record<string, { motif: number; pal: Pal; seed: number }> = {
  wedding: { motif: 0, pal: ["#f7c690", "#c8607a", "#3a2340"], seed: 3 },
  birthday: { motif: 5, pal: ["#2d2442", "#6b4775", "#f3c26b"], seed: 11 },
  baby: { motif: 2, pal: ["#fdf0e6", "#f2c6cf", "#7a4a5a"], seed: 5 },
  baptism: { motif: 2, pal: ["#eef4f7", "#b9d3e0", "#3d5a6c"], seed: 8 },
  corporate: { motif: 1, pal: ["#1c2532", "#3e4c66", "#ffd38a"], seed: 2 },
  graduation: { motif: 7, pal: ["#ece5cb", "#b9b48a", "#454529"], seed: 7 },
  other: { motif: 6, pal: ["#f8e8d6", "#e5b68a", "#7a5422"], seed: 4 },
};
const DUSK = "#2d2442";

export function coverScene(eventType: string, id = "cv"): string {
  const sc = SCENES[eventType] ?? SCENES.other;
  const [top, bottom, c] = sc.pal;
  let s = (sc.seed * 7919 + 13) % 2147483647;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const g = `${id}-${eventType}`;
  let o = `<svg viewBox="0 0 100 125" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs><linearGradient id="${g}" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs><rect width="100" height="125" fill="url(#${g})"/>`;
  for (let k = 0; k < 9; k++) o += `<circle cx="${(r() * 100).toFixed(1)}" cy="${(r() * 75).toFixed(1)}" r="${(3 + r() * 9).toFixed(1)}" fill="#fff" opacity="${(0.08 + r() * 0.18).toFixed(2)}"/>`;
  const m = sc.motif;
  // Matrimonio: due fedi intrecciate sopra colline al tramonto.
  if (m === 0) {
    o += `<circle cx="72" cy="40" r="12" fill="#fff" opacity=".4"/><path d="M0 92Q30 80 60 90T100 86V125H0Z" fill="${c}" opacity=".35"/><path d="M0 104Q40 94 100 106V125H0Z" fill="${c}" opacity=".7"/>`;
    o += `<circle cx="44" cy="62" r="13" fill="none" stroke="#f3d48a" stroke-width="4.5"/><circle cx="57" cy="62" r="13" fill="none" stroke="#fbe7b6" stroke-width="4.5"/><path d="M34 55a12 12 0 0 1 7-6" stroke="#fff" stroke-width="1.4" fill="none"/><path d="M57 44l3-5 3 5-3 3z" fill="#fff"/>`;
  }
  if (m === 1) {
    const fl = (x: number, a: number) => `<g transform="rotate(${a} ${x} 80)" fill="none" stroke="${c}" stroke-width="1.6"><path d="M${x - 6} 36h12l-2 26q-4 5-8 0z" fill="#fff" fill-opacity=".25"/><path d="M${x} 66v20M${x - 6} 87h12"/></g>`;
    o += fl(40, -14) + fl(60, 14);
    for (let k = 0; k < 9; k++) o += `<circle cx="${(38 + r() * 24).toFixed(1)}" cy="${(40 + r() * 20).toFixed(1)}" r="${(0.6 + r()).toFixed(2)}" fill="#fff"/>`;
    o += `<path d="M50 24v8M46 28h8M47.2 25.2l5.6 5.6M52.8 25.2l-5.6 5.6" stroke="#fff" stroke-width="1.2"/>`;
  }
  if (m === 2) {
    for (let k = 0; k < 7; k++) { const a = (k / 7) * 6.28; o += `<path d="M50 112L${(50 + Math.cos(a) * 15).toFixed(1)} ${(55 + Math.sin(a) * 11).toFixed(1)}" stroke="#56683f" stroke-width="1.2"/>`; }
    const fs: [number, number, number, string][] = [[50, 55, 11, "#fff"], [37, 50, 8, top], [63, 49, 9, "#fff"], [41, 64, 8, "#fff"], [60, 64, 8.5, bottom], [50, 42, 7, "#fff"], [30, 61, 6, "#fff"], [70, 60, 6, bottom]];
    for (const [x, y, rr, f] of fs) o += `<circle cx="${x}" cy="${y}" r="${rr}" fill="${f}" stroke="${c}" stroke-opacity=".25"/><circle cx="${x}" cy="${y}" r="${(rr * 0.45).toFixed(2)}" fill="none" stroke="${c}" stroke-opacity=".3"/>`;
    o += `<path d="M44 92h12l-2 8h-8z" fill="${c}" opacity=".8"/>`;
  }
  if (m === 5 || m === 6) {
    o += `<path d="M-5 30Q50 58 105 26" stroke="${c}" stroke-width=".7" fill="none"/>`;
    for (let k = 0; k < 11; k++) {
      const t = k / 10, x = -5 + t * 110, y = (1 - t) * (1 - t) * 30 + 2 * (1 - t) * t * 58 + t * t * 26 + 3;
      o += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="#ffd98a" opacity=".25"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.7" fill="#ffe7b0"/>`;
    }
    // Compleanno: palloncini sotto le lucine, coriandoli.
    if (m === 5) {
      const balloons: [number, number, string][] = [[30, 74, "#e07a8c"], [50, 66, "#f3c26b"], [69, 76, "#8fb3c9"]];
      for (const [x, y, f] of balloons) o += `<path d="M${x} ${y + 13}q-3 10 2 20t0 20" stroke="#f6eedf" stroke-width=".6" fill="none"/><ellipse cx="${x}" cy="${y}" rx="9" ry="11.5" fill="${f}"/><ellipse cx="${x - 3}" cy="${y - 4}" rx="2.2" ry="3.4" fill="#fff" opacity=".45"/><path d="M${x - 1.5} ${y + 11.5}h3l-1.5 2z" fill="${f}"/>`;
      for (let k = 0; k < 18; k++) o += `<rect x="${(r() * 100).toFixed(1)}" y="${(40 + r() * 80).toFixed(1)}" width="1.6" height="3" rx=".5" fill="${["#f3c26b", "#e07a8c", "#8fb3c9", "#fff"][k % 4]}" transform="rotate(${Math.round(r() * 90)} ${(r() * 100).toFixed(1)} 80)" opacity=".8"/>`;
    } else {
      o += `<rect y="92" width="100" height="33" fill="${DUSK}"/>`;
      for (let k = 0; k < 4; k++) { const x = 22 + k * 19, h = 12 + r() * 12; o += `<circle cx="${x}" cy="${(88 - h).toFixed(1)}" r="7" fill="#ffd38a" opacity=".25"/><rect x="${x - 2}" y="${(92 - h).toFixed(1)}" width="4" height="${h.toFixed(1)}" fill="#f6eedf"/><ellipse cx="${x}" cy="${(88 - h).toFixed(1)}" rx="1.6" ry="3" fill="#ffd38a"/>`; }
    }
  }
  if (m === 7) {
    o += `<circle cx="52" cy="46" r="11" fill="#fff" opacity=".55"/><path d="M0 82Q25 68 55 80T100 74V125H0Z" fill="${c}" opacity=".35"/><path d="M0 96Q30 84 60 95T100 90V125H0Z" fill="${c}" opacity=".6"/>`;
    for (let k = 0; k < 4; k++) { const x = 12 + k * 24 + r() * 6, h = 20 + r() * 10; o += `<ellipse cx="${x.toFixed(1)}" cy="${(96 - h / 2).toFixed(1)}" rx="3.2" ry="${(h / 2).toFixed(1)}" fill="${c}"/>`; }
    o += `<path d="M0 108Q50 98 100 110V125H0Z" fill="${c}"/>`;
  }
  return o + "</svg>";
}

export function CoverArt({ eventType, className, id }: { eventType: string; className?: string; id?: string }) {
  return <span className={className} aria-hidden="true" dangerouslySetInnerHTML={{ __html: coverScene(eventType, id) }} />;
}
