import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";

// Materiali da stampare dell'album fotografico: ogni foglio porta il QR della pagina pubblica dell'album, dove gli
// ospiti scrivono il loro nome e caricano le foto. Quattro formati, tutti su carta europea (serie A):
// - locandina: un foglio intero (A3, A4, A5, A6), da appoggiare o appendere all'ingresso;
// - segnaposto: cartoncino da tavolo da piegare (faccia 148×105 mm), 1 su A5, 2 su A4, 4 su A3;
// - biglietti: 85×55 mm (formato biglietto da visita), 10 su A4, 21 su A3, con i segni di taglio;
// - etichette: quadrati 60×60 mm, 12 su A4, 6 su A5, con i segni di taglio.
// Il QR è vettoriale (nitido a qualunque dimensione), nero su bianco per essere letto da ogni telefono.

export type PrintLayout = "flyer" | "tent" | "cards" | "labels";
export type Paper = "A3" | "A4" | "A5" | "A6";
export const PRINT_PAPERS: Record<PrintLayout, Paper[]> = {
  flyer: ["A3", "A4", "A5", "A6"],
  tent: ["A3", "A4", "A5"],
  cards: ["A3", "A4"],
  labels: ["A4", "A5"],
};
export const isPrintLayout = (v: unknown): v is PrintLayout => typeof v === "string" && v in PRINT_PAPERS;

export type PrintInput = {
  layout: PrintLayout;
  paper: Paper;
  url: string; // indirizzo pubblico dell'album (quello nel QR)
  title: string;
  date: string; // già formattata («12 giugno 2027»)
  venue: string;
  message: string; // frase per gli ospiti (facoltativa)
  accent: string; // #rrggbb
  lang: "it" | "en";
};

const MM = 72 / 25.4;
const SIZES: Record<Paper, [number, number]> = { A3: [297, 420], A4: [210, 297], A5: [148, 210], A6: [105, 148] };
const INK = "#2a2119";
const SOFT = "#7a6a58";
const LINE = "#d9cdbd";

const here = path.dirname(fileURLToPath(import.meta.url));
const FONT_DIR = path.join(here, "..", "assets", "fonts");
const FONTS = {
  display: "fraunces-latin-300-normal.ttf",
  displayRegular: "fraunces-latin-400-normal.ttf",
  displayItalic: "fraunces-latin-300-italic.ttf",
  text: "jost-latin-300-normal.ttf",
  textRegular: "jost-latin-400-normal.ttf",
  textMedium: "jost-latin-500-normal.ttf",
} as const;
type FontName = keyof typeof FONTS;

const COPY = {
  it: {
    kicker: "Condividi le tue foto",
    message: "Aiutateci a raccogliere i ricordi di questa giornata",
    steps: ["Inquadra il codice", "Scrivi il tuo nome", "Carica le tue foto"],
    short: "Inquadra il codice e carica le tue foto",
    label: "Scatta · Condividi",
  },
  en: {
    kicker: "Share your photos",
    message: "Help us collect the memories of this day",
    steps: ["Scan the code", "Write your name", "Upload your photos"],
    short: "Scan the code and upload your photos",
    label: "Snap · Share",
  },
};

export async function buildAlbumPrint(input: PrintInput): Promise<Buffer> {
  const papers = PRINT_PAPERS[input.layout];
  const paper = papers.includes(input.paper) ? input.paper : papers.includes("A4") ? "A4" : papers[0];
  const qr = QRCode.create(input.url, { errorCorrectionLevel: "M" });
  const [pw, ph] = pageSize(input.layout, paper);
  const doc = new PDFDocument({ size: [pw * MM, ph * MM], margin: 0, autoFirstPage: true, info: { Title: `${input.title || "Album"} · QR`, Author: "Bespoke Invite" } });
  for (const [name, file] of Object.entries(FONTS)) doc.registerFont(name, path.join(FONT_DIR, file));
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));
  const ctx: Ctx = { doc, input, qr: qr.modules, copy: COPY[input.lang] };

  if (input.layout === "flyer") flyer(ctx, 0, 0, pw, ph);
  else if (input.layout === "tent") grid(ctx, pw, ph, 148, 210, 0, (x, y) => tent(ctx, x, y), true);
  else if (input.layout === "cards") grid(ctx, pw, ph, 85, 55, 0, (x, y) => card(ctx, x, y));
  else grid(ctx, pw, ph, 60, 60, 7, (x, y) => label(ctx, x, y));

  doc.end();
  return done;
}

// Pagina: il segnaposto su A4 sta in orizzontale (due cartoncini affiancati); il resto in verticale.
function pageSize(layout: PrintLayout, paper: Paper): [number, number] {
  const [w, h] = SIZES[paper];
  return layout === "tent" && paper === "A4" ? [h, w] : [w, h];
}

type Ctx = { doc: PDFKit.PDFDocument; input: PrintInput; qr: { size: number; get(r: number, c: number): number }; copy: (typeof COPY)["it"] };

// ───────── strumenti di disegno (misure in mm) ─────────
function font(ctx: Ctx, name: FontName, size: number, color = INK) {
  ctx.doc.font(name).fontSize(size).fillColor(color);
}
// Testo centrato in una larghezza, con la dimensione ridotta finché non sta nelle righe ammesse.
function fitText(ctx: Ctx, text: string, name: FontName, x: number, y: number, w: number, maxSize: number, minSize: number, maxLines: number, opts: { color?: string; align?: "center" | "left"; spacing?: number; lineGap?: number } = {}): number {
  if (!text) return y;
  const doc = ctx.doc;
  let size = maxSize;
  doc.font(name);
  for (; size > minSize; size -= 0.5) {
    doc.fontSize(size);
    const lineH = doc.currentLineHeight(true) + (opts.lineGap ?? 0);
    if (doc.heightOfString(text, { width: w * MM, characterSpacing: opts.spacing ?? 0, lineGap: opts.lineGap ?? 0 }) <= lineH * maxLines + 0.5) break;
  }
  font(ctx, name, size, opts.color ?? INK);
  doc.text(text, x * MM, y * MM, { width: w * MM, align: opts.align ?? "center", characterSpacing: opts.spacing ?? 0, lineGap: opts.lineGap ?? 0, height: doc.currentLineHeight(true) * maxLines * 1.15 + 2, ellipsis: true });
  return doc.y / MM;
}
function kicker(ctx: Ctx, text: string, x: number, y: number, w: number, size: number, align: "center" | "left" = "center"): number {
  return fitText(ctx, text.toUpperCase(), "textMedium", x, y, w, size, size * 0.7, 1, { color: ctx.input.accent, align, spacing: size * 0.22 });
}
// QR vettoriale: un quadrato per modulo, uniti per riga per un file leggero.
function drawQr(ctx: Ctx, x: number, y: number, size: number) {
  const { doc, qr } = ctx;
  const n = qr.size;
  const quiet = 2; // margine bianco attorno (moduli): il foglio è bianco, ne basta poco
  const m = size / (n + quiet * 2);
  doc.save().rect(x * MM, y * MM, size * MM, size * MM).fill("#ffffff");
  doc.fillColor("#111111");
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!qr.get(r, c)) { c++; continue; }
      let e = c;
      while (e < n && qr.get(r, e)) e++;
      doc.rect((x + (quiet + c) * m) * MM, (y + (quiet + r) * m) * MM, (e - c) * m * MM + 0.05, m * MM + 0.05);
      c = e;
    }
  }
  doc.fill().restore();
}
function rule(ctx: Ctx, cx: number, y: number, w: number) {
  ctx.doc.save().moveTo((cx - w / 2) * MM, y * MM).lineTo((cx + w / 2) * MM, y * MM).lineWidth(0.6).strokeColor(ctx.input.accent).stroke().restore();
}
function shortUrl(url: string) {
  return url.replace(/^https?:\/\//, "");
}
function subtitle(ctx: Ctx) {
  return [ctx.input.date, ctx.input.venue].filter(Boolean).join("  ·  ");
}

// Pezzi uguali ripetuti su un foglio, centrati, con i segni di taglio agli angoli (non sul cartoncino).
function grid(ctx: Ctx, pw: number, ph: number, w: number, h: number, gap: number, draw: (x: number, y: number) => void, exact = false) {
  const cols = Math.max(1, Math.floor((pw - (exact ? 0 : 16) + gap) / (w + gap)));
  const rows = Math.max(1, Math.floor((ph - (exact ? 0 : 16) + gap) / (h + gap)));
  const ox = (pw - (cols * w + (cols - 1) * gap)) / 2;
  const oy = (ph - (rows * h + (rows - 1) * gap)) / 2;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) draw(ox + c * (w + gap), oy + r * (h + gap));
  if (cols * rows > 1 || !exact) cropMarks(ctx, ox, oy, cols, rows, w, h, gap);
}
function cropMarks(ctx: Ctx, ox: number, oy: number, cols: number, rows: number, w: number, h: number, gap: number) {
  const doc = ctx.doc;
  doc.save().lineWidth(0.25).strokeColor("#9a8f84");
  const xs = new Set<number>();
  const ys = new Set<number>();
  for (let c = 0; c < cols; c++) { xs.add(ox + c * (w + gap)); xs.add(ox + c * (w + gap) + w); }
  for (let r = 0; r < rows; r++) { ys.add(oy + r * (h + gap)); ys.add(oy + r * (h + gap) + h); }
  const top = oy;
  const bottom = oy + rows * h + (rows - 1) * gap;
  const left = ox;
  const right = ox + cols * w + (cols - 1) * gap;
  const L = 4; // lunghezza del segno (mm), fuori dall'area dei pezzi
  for (const x of xs) {
    if (top - 1.5 > 0) doc.moveTo(x * MM, (top - 1.5 - L) * MM).lineTo(x * MM, (top - 1.5) * MM);
    doc.moveTo(x * MM, (bottom + 1.5) * MM).lineTo(x * MM, (bottom + 1.5 + L) * MM);
  }
  for (const y of ys) {
    if (left - 1.5 > 0) doc.moveTo((left - 1.5 - L) * MM, y * MM).lineTo((left - 1.5) * MM, y * MM);
    doc.moveTo((right + 1.5) * MM, y * MM).lineTo((right + 1.5 + L) * MM, y * MM);
  }
  doc.stroke().restore();
}

// ───────── Locandina ─────────
function flyer(ctx: Ctx, x0: number, y0: number, W: number, H: number) {
  const { doc, copy, input } = ctx;
  const s = W / 210; // proporzioni pensate sull'A4
  const m = 14 * s;
  // cornice doppia sottile
  doc.save().lineWidth(0.8 * s).strokeColor(input.accent).rect((x0 + m) * MM, (y0 + m) * MM, (W - 2 * m) * MM, (H - 2 * m) * MM).stroke();
  doc.lineWidth(0.3 * s).rect((x0 + m + 2.2 * s) * MM, (y0 + m + 2.2 * s) * MM, (W - 2 * m - 4.4 * s) * MM, (H - 2 * m - 4.4 * s) * MM).stroke().restore();
  const inner = W - 2 * m - 24 * s;
  const cx = x0 + W / 2;
  const left = x0 + m + 12 * s;
  let y = y0 + m + 20 * s;
  y = kicker(ctx, copy.kicker, left, y, inner, 10 * s);
  y = fitText(ctx, input.title || "Album", "display", left, y + 6 * s, inner, 40 * s, 20 * s, 2);
  if (subtitle(ctx)) y = fitText(ctx, subtitle(ctx), "text", left, y + 3 * s, inner, 11.5 * s, 8 * s, 1, { color: SOFT, spacing: 0.4 * s });
  rule(ctx, cx, y + 8 * s, 22 * s);
  // In basso: tre passi numerati e l'indirizzo. In mezzo, centrati nello spazio che resta: il QR e la frase.
  const sy = y0 + H - m - 16 * s - 24 * s;
  const msgH = 16 * s;
  const areaTop = y + 16 * s;
  const areaH = sy - 8 * s - areaTop;
  const qrSize = Math.min(W * 0.56, areaH - msgH - 8 * s);
  const qrTop = areaTop + (areaH - (qrSize + 8 * s + msgH)) / 2;
  drawQr(ctx, cx - qrSize / 2, qrTop, qrSize);
  const msg = input.message || copy.message;
  fitText(ctx, msg, "displayItalic", left + 8 * s, qrTop + qrSize + 8 * s, inner - 16 * s, 15 * s, 10 * s, 2, { color: INK });
  const colW = inner / 3;
  copy.steps.forEach((step, i) => {
    const sx = left + i * colW;
    fitText(ctx, String(i + 1), "displayRegular", sx, sy, colW, 18 * s, 12 * s, 1, { color: input.accent });
    fitText(ctx, step, "text", sx + 2 * s, sy + 9 * s, colW - 4 * s, 9 * s, 6.5 * s, 2, { color: SOFT });
  });
  fitText(ctx, shortUrl(input.url), "textRegular", left, y0 + H - m - 11 * s, inner, 8 * s, 6 * s, 1, { color: SOFT, spacing: 0.3 * s });
}

// ───────── Segnaposto da tavolo (da piegare) ─────────
// Cartoncino 148×210: la metà superiore è capovolta, così a cartoncino piegato entrambe le facce si leggono dritte.
function tent(ctx: Ctx, x: number, y: number) {
  const { doc } = ctx;
  const W = 148;
  const H = 105;
  // faccia superiore capovolta (ruotata di 180° attorno al suo centro)
  doc.save();
  doc.rotate(180, { origin: [(x + W / 2) * MM, (y + H / 2) * MM] });
  tentFace(ctx, x, y, W, H);
  doc.restore();
  tentFace(ctx, x, y + H, W, H);
  // linea di piega: tratteggio leggero solo ai lati
  doc.save().lineWidth(0.3).strokeColor(LINE).dash(1.5 * MM, { space: 1.5 * MM });
  doc.moveTo(x * MM, (y + H) * MM).lineTo((x + 8) * MM, (y + H) * MM).moveTo((x + W - 8) * MM, (y + H) * MM).lineTo((x + W) * MM, (y + H) * MM).stroke();
  doc.undash().restore();
}
function tentFace(ctx: Ctx, x: number, y: number, W: number, H: number) {
  const { doc, copy, input } = ctx;
  const m = 9;
  doc.save().lineWidth(0.5).strokeColor(input.accent).rect((x + m - 3) * MM, (y + m - 3) * MM, (W - 2 * m + 6) * MM, (H - 2 * m + 6) * MM).stroke().restore();
  const q = H - 2 * m - 14;
  drawQr(ctx, x + m + 4, y + (H - q) / 2, q);
  const tx = x + m + q + 11;
  const tw = W - (tx - x) - m - 2;
  let ty = y + m + 6;
  ty = kicker(ctx, copy.kicker, tx, ty, tw, 7, "left");
  ty = fitText(ctx, input.title || "Album", "display", tx, ty + 2.5, tw, 19, 10, 2, { align: "left" });
  if (subtitle(ctx)) ty = fitText(ctx, subtitle(ctx), "text", tx, ty + 1.5, tw, 7.5, 6, 2, { color: SOFT, align: "left" });
  ty += 4;
  doc.save().moveTo(tx * MM, ty * MM).lineTo((tx + 14) * MM, ty * MM).lineWidth(0.5).strokeColor(input.accent).stroke().restore();
  ty += 3.5;
  copy.steps.forEach((step, i) => {
    font(ctx, "displayRegular", 9, input.accent);
    doc.text(String(i + 1), tx * MM, ty * MM, { width: 5 * MM, lineBreak: false });
    font(ctx, "text", 8, SOFT);
    doc.text(step, (tx + 5) * MM, (ty + 0.4) * MM, { width: (tw - 5) * MM, lineBreak: false, ellipsis: true });
    ty += 5.2;
  });
}

// ───────── Biglietto 85×55 ─────────
function card(ctx: Ctx, x: number, y: number) {
  const { copy, input } = ctx;
  const W = 85;
  const H = 55;
  const q = 41;
  drawQr(ctx, x + 6, y + (H - q) / 2, q);
  const tx = x + 6 + q + 4;
  const tw = W - (tx - x) - 5;
  let ty = y + 9;
  ty = kicker(ctx, copy.kicker, tx, ty, tw, 5.2, "left");
  ty = fitText(ctx, input.title || "Album", "display", tx, ty + 1.8, tw, 12, 7.5, 3, { align: "left" });
  if (input.date) ty = fitText(ctx, input.date, "text", tx, ty + 1, tw, 6.5, 5, 1, { color: SOFT, align: "left" });
  fitText(ctx, copy.short, "text", tx, y + H - 15, tw, 6.3, 5, 2, { color: SOFT, align: "left" });
}

// ───────── Etichetta 60×60 ─────────
function label(ctx: Ctx, x: number, y: number) {
  const { doc, copy, input } = ctx;
  const W = 60;
  doc.save().lineWidth(0.4).strokeColor(input.accent).roundedRect((x + 2) * MM, (y + 2) * MM, (W - 4) * MM, (W - 4) * MM, 3 * MM).stroke().restore();
  const q = 36;
  drawQr(ctx, x + (W - q) / 2, y + 6, q);
  let ty = y + 6 + q + 1.5;
  ty = kicker(ctx, copy.label, x + 5, ty, W - 10, 5.6);
  fitText(ctx, input.title || "Album", "display", x + 5, ty + 0.8, W - 10, 9, 6, 1);
}
