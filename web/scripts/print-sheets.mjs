#!/usr/bin/env node
/**
 * print-sheets.mjs — hojas de imposicion 1:1 (mm reales) para imprimir los
 * insertos de los llaveros de acrilico.
 *
 * Cada inserto es una pieza fisica que va DENTRO del acrilico. Hay dos llaveros:
 *   old: 28 mm de ancho x 47 mm de alto (consolas viejas: PS2, PS3, PS1, GC...).
 *   std: 32 mm de ancho x 46 mm de alto (PS4, PS5, Switch, PC, posters).
 * Doble cara. Frente y reverso son piezas fisicas separadas, asi que generamos
 * DOS PDFs (frentes y reversos) o uno intercalado con --pair.
 *
 * Modos de ajuste (--fit):
 *   cover    (default) recorta al centro para LLENAR el inserto (sin barras).
 *   contain  arte completo + relleno con color del borde del arte limpio.
 *   window   inserto fisico con zona blanca arriba para el agujero (legacy).
 *   art      arte completo (NUNCA recortado) centrado sobre blanco.
 *   fill     llena la ventana recortando los costados (alias de cover).
 *   stretch  deforma el arte para llenar sin recortar nada.
 *   poster   llena el slot SIN marcas de corte ni texto (posters/covers PS4+).
 *   smart    INTELIGENTE: estira ~5% + cover con foco -> cero bandas, recorte minimo.
 *
 * Modo AUTO (--size auto): agrupa por llavero segun la consola del juego
 * (AUTO_SIZE_MAP) y aplica el fit por seccion (AUTO_FIT_MAP), todo en un PDF.
 *
 * Uso:
 *   node scripts/print-sheets.mjs                      # std, Carta, cover, front+back
 *   node scripts/print-sheets.mjs --size auto          # AUTO por consola (recomendado)
 *   node scripts/print-sheets.mjs --size old --fit contain
 *   node scripts/print-sheets.mjs --count 24
 *   node scripts/print-sheets.mjs --paper a4
 *   node scripts/print-sheets.mjs --only mgs3,skyrim,elden-ring
 *   node scripts/print-sheets.mjs --fit art --side front
 *
 * Salida: web/print/... .pdf  y web/print/last.json con el resultado.
 */

import { PDFDocument, rgb } from 'pdf-lib';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MANIFEST = path.join(ROOT, 'src', 'data', 'games.json');
const COVERS = path.join(ROOT, 'public');
const OUT_DIR = path.join(ROOT, 'print');
const TMP_DIR = path.join(OUT_DIR, '.tmp');

const MM = 72 / 25.4; // mm -> points

// ── Medidas de llavero (seleccionables con --size) ──────────────────────────
// Cada llavero define el tamano FISICO del slot de foto (donde entra el arte).
//   old: llavero viejo, slot 28x47mm (ratio 0.596, muy alto) -> PS2/PS3/PS1/GC.
//   std: llavero MODERNO, slot 32x46mm (ratio 0.696 -> casi igual a posters 2:3
//        y caratulas PS4/PS5; el arte entra con recorte minimo) -> PS4/PS5/Switch.
const SIZES = {
  // Viejo REAL (medido por el usuario): 2.8cm ancho x 4.7cm alto -> PS2/PS3. Ratio 0.596.
  old: { w: 28, h: 47 },
  new: { w: 32, h: 46 },
  // Moderno REAL (medido): 3.2cm ancho x 4.6cm alto -> PS4/PS5 y resto.
  // Ratio 0.696. El arte viene en 0.800; cover recorta ~13% de ancho.
  // ⚠️ CONGELADO: el usuario aprobo PS4/PS5/PC como PERFECTOS con 32x46 + smart.
  // NO cambiar estas medidas ni el fit de std sin pedirle permiso.
  std: { w: 32, h: 46 },
};
const DEFAULT_SIZE = 'std';

// Auto-split por consola (modo "auto"): manda cada juego al llavero que mejor le
// queda segun la prueba fisica del usuario.
//   - std   (32x46, ratio 0.696) -> TODO juego (viejos y modernos). El usuario
//     comprobo que las caratulas viejas (PS2/PS3/Xbox, arte 0.800) entran MEJOR
//     en el llavero moderno que en el viejo: slot 0.696 esta mas cerca del arte
//     que el viejo 0.596, asi que el recorte/estiron es minimo y se ve entera.
//   - old   (28x47, ratio 0.596) -> solo POSTERS/PELICULAS (MOVIE). El slot alto
//     y angosto les queda pintado: con SMART la caratula se ve completa.
// Editar aca si alguna plataforma cambia de llavero.
const AUTO_SIZE_MAP = {
  PS2: 'std', PS3: 'std', PS1: 'std', GC: 'std', XBOX360: 'std',
  PS4: 'std', PS5: 'std', SWITCH: 'std', PC: 'std', MOVIE: 'old',
};
const AUTO_ORDER = ['old', 'std', 'new']; // orden de aparicion de las secciones en el PDF

// Fit automatico por seccion en modo "auto": el arte viene en ratio 0.800.
//   - std (0.696): cercano al arte -> SMART (sin bandas, recorte minimo).
//   - old (0.596): posters verticales -> SMART (recorte casi nulo, caratula entera).
// ⚠️ CONGELADO: std='smart' aprobado por el usuario (PS4/PS5/PC perfectos). NO tocar.
const AUTO_FIT_MAP = { old: 'smart', std: 'smart', new: 'smart' };

const GUTTER = 4;      // separacion entre piezas pegadas: cortas sobre la linea (mm)
const PAGE_MARGIN = 0; // la grilla centrada deja los minimos de la hoja sola

// Resolucion de impresion: 300 DPI sobre el inserto real.
const DPI = 300;

// Estas se reasignan en main() segun --size (let, no const).
let INS_W = SIZES[DEFAULT_SIZE].w; // mm
let INS_H = SIZES[DEFAULT_SIZE].h; // mm
let PX_W = Math.round((INS_W / 25.4) * DPI);
let PX_H = Math.round((INS_H / 25.4) * DPI);
// Modo art legacy: la imagen ES la pieza (arte completo, sin marcas).
const ART_H_MM = 35; // solo aplica al llavero viejo (window); obsoleto en el nuevo
const PX_ART_H = Math.round((ART_H_MM / 25.4) * DPI); // ~414px

const PAPERS = {
  letter: { w: 215.9, h: 279.4, label: 'Carta' },
  a4: { w: 210.0, h: 297.0, label: 'A4' },
};

const VALID_FITS = ['cover', 'contain', 'window', 'art', 'fill', 'stretch', 'poster', 'smart'];
const VALID_SIZES = ['new', 'old', 'std', 'auto'];

function parseArgs(argv) {
  const args = { fit: 'cover', paper: 'letter', size: DEFAULT_SIZE, count: 0, only: null, side: 'both', selection: false, pair: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fit') args.fit = argv[++i];
    else if (a === '--size') args.size = argv[++i];
    else if (a === '--paper') args.paper = argv[++i];
    else if (a === '--count') args.count = parseInt(argv[++i], 10) || 0;
    else if (a === '--only') args.only = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--side') args.side = argv[++i];
    else if (a === '--selection') args.selection = true;
    else if (a === '--pair') args.pair = true;
  }
  return args;
}

/** True si el pixel RGB promedio (0-255) es "blanco" (marco/lienzo). */
function isWhitePx(data, i, threshold = 236) {
  return (data[i] + data[i + 1] + data[i + 2]) / 3 > threshold;
}

/**
 * Devuelve true si la fila (kind='row') o columna (kind='col') `idx` es
 * practicamente blanca en todo su largo (para detectar marco/lienzo blanco).
 */
function rowColWhite(data, w, h, ch, kind, idx, isWhiteFn) {
  if (kind === 'row') {
    for (let x = 0; x < w; x++) if (!isWhiteFn(data, (idx * w + x) * ch)) return false;
    return true;
  }
  for (let y = 0; y < h; y++) if (!isWhiteFn(data, (y * w + idx) * ch)) return false;
  return true;
}

/**
 * Elimina marcos/lienzos BLANCOS que traen algunos scans (p. ej. Black Ops II,
 * Far Cry 3, Sonic Generations). Dos pasos:
 *  (a) Recorta franjas blancas VERTICALES pegadas arriba/abajo (cap 16%/lado).
 *  (b) Si el arte real ocupa poco del lienzo (area < 72%), calcula el bbox
 *      blanco de 4 lados y recorta (arte "flotando" sobre lienzo blanco).
 * Devuelve { buffer, width, height }. Si no hay marco, devuelve intacto.
 */
async function stripWhiteFrame(absPath) {
  const oriented = await sharp(absPath).rotate().png().toBuffer();
  const meta = await sharp(oriented).metadata();
  const W = meta.width, H = meta.height;

  // Muestreo chico para decidir sin cargar full-res.
  const sw = 300, sh = Math.max(1, Math.round((sw * H) / W));
  const { info, data } = await sharp(oriented)
    .resize(sw, sh, { fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height, ch = info.channels;

  const rowAvg = (y) => { let s = 0; for (let x = 0; x < w; x++) { const i = (y * w + x) * ch; s += data[i] + data[i + 1] + data[i + 2]; } return s / (3 * w); };

  // Gate por area real (trim de 4 lados): si el arte ocupa poco del lienzo,
  // es una caratula "flotando" sobre blanco -> recortar bbox de 4 lados.
  let areaFrac = 1;
  try {
    const { info: ti } = await sharp(oriented).trim({ threshold: 30 }).toBuffer({ resolveWithObject: true });
    areaFrac = (ti.width * ti.height) / (W * H);
  } catch { /* no trim */ }

  // (a) LIENZO FLOTANTE: arte chico sobre blanco en los 4 lados -> bbox completo.
  if (areaFrac < 0.72) {
    let l = 0, r = w - 1, t = 0, b = h - 1;
    while (l < r && rowColWhite(data, w, h, ch, 'col', l, isWhitePx)) l++;
    while (r > l && rowColWhite(data, w, h, ch, 'col', r, isWhitePx)) r--;
    while (t < b && rowColWhite(data, w, h, ch, 'row', t, isWhitePx)) t++;
    while (b > t && rowColWhite(data, w, h, ch, 'row', b, isWhitePx)) b--;
    if (l > 0 || r < w - 1 || t > 0 || b < h - 1) {
      const left = Math.round(l * (W / w));
      const topB = Math.round(t * (H / h));
      const right = Math.round((w - 1 - r) * (W / w));
      const botB = Math.round((h - 1 - b) * (H / h));
      const cw = W - left - right;
      const chh = H - topB - botB;
      if (cw > W * 0.3 && chh > H * 0.3) {
        const buffer = await sharp(oriented).extract({ left, top: topB, width: cw, height: chh }).png().toBuffer();
        return { buffer, width: cw, height: chh };
      }
    }
  }

  // (b) FRANJA VERTICAL pegada arriba/abajo (cap 16%/lado, evita comerse arte claro).
  const CAP = 0.16;
  let top = 0; while (top < h * CAP && rowAvg(top) > 236) top++;
  let bot = 0; while (bot < h * CAP && rowAvg(h - 1 - bot) > 236) bot++;
  const hasVerticalBand = top / h >= 0.008 || bot / h >= 0.008;
  const topPx = Math.round((top / h) * H);
  const botPx = Math.round((bot / h) * H);
  const newH = H - topPx - botPx;
  if (hasVerticalBand && newH > Math.round(H * 0.6)) {
    const buffer = await sharp(oriented).extract({ left: 0, top: topPx, width: W, height: newH }).png().toBuffer();
    return { buffer, width: W, height: newH };
  }

  return { buffer: oriented, width: W, height: H };
}

/**
 * Color promedio de los bordes del arte (para rellenar en modo contain).
 * Acepta un buffer ya orientado/limpio (preferido) o un path.
 * `alreadyOriented` evita re-rotar y re-decoder el buffer.
 */
async function borderColor(src, alreadyOriented = false) {
  try {
    const img = alreadyOriented ? sharp(src) : sharp(src).rotate();
    const { dominant } = await img.resize(40, 50, { fit: 'inside' }).stats();
    const { r, g, b } = dominant;
    return { r: r / 255, g: g / 255, b: b / 255 };
  } catch {
    return { r: 0.08, g: 0.08, b: 0.1 };
  }
}

/** Pre-procesa una caratula al ratio exacto del inserto y devuelve un PNG buffer. */
async function prepare(absPath, fit, pxW, pxH) {
  PX_W = pxW; PX_H = pxH; // usados por prepareWindow/art legacy
  // Limpiar marco blanco del arte una sola vez; todos los modos parten de aca.
  const { buffer: cleanBuf } = await stripWhiteFrame(absPath);
  const base = sharp(cleanBuf);

  if (fit === 'cover' || fit === 'fill') {
    return base
      .resize(pxW, pxH, { fit: 'cover', position: 'attention' })
      .png()
      .toBuffer();
  }
  if (fit === 'window') return prepareWindow(cleanBuf);
  if (fit === 'art') {
    return base
      .resize(pxW, pxH, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } })
      .png()
      .toBuffer();
  }
  if (fit === 'stretch') {
    // Deforma el arte para llenar la celda SIN recortar (ignoreAspectRatio).
    return base
      .resize(pxW, pxH, { fit: 'fill' })
      .png()
      .toBuffer();
  }
  if (fit === 'poster') {
    return base
      .resize(pxW, pxH, { fit: 'cover', position: 'attention' })
      .png()
      .toBuffer();
  }
  if (fit === 'smart') {
    // INTELIGENTE: estira ~5% (ancho extra) y luego recorta con foco. Reduce
    // bandas casi a cero sin deformar perceptiblemente.
    const interim = await base
      .resize(Math.round(pxW * 1.05), pxH, { fit: 'cover', position: 'attention' })
      .png()
      .toBuffer();
    return sharp(interim)
      .resize(pxW, pxH, { fit: 'cover', position: 'attention' })
      .png()
      .toBuffer();
  }
  // contain: arte completo + relleno de color de borde del arte YA limpio
  const { r, g, b } = await borderColor(cleanBuf, true);
  const bg = { r: Math.round(r * 255), g: Math.round(g * 255), b: Math.round(b * 255), alpha: 1 };
  return base
    .resize(pxW, pxH, { fit: 'contain', background: bg })
    .png()
    .toBuffer();
}

/**
 * window: inserto fisico con zona blanca arriba para el agujero (legacy).
 * Arte a ratio 0.800 exacto; el resto se reparte en padding.
 */
async function prepareWindow(artBuf) {
  const artH = Math.round(PX_W / 0.8);
  const bottomPad = Math.round((4 / 25.4) * DPI);
  const topPad = PX_H - artH - bottomPad;
  const art = await sharp(artBuf)
    .resize(PX_W, artH, { fit: 'cover', position: 'attention' })
    .png()
    .toBuffer();
  const holeY = Math.round((4.5 / 25.4) * DPI);
  const holeR = Math.round((1.6 / 25.4) * DPI);
  const svg = Buffer.from(
    `<svg width="${PX_W}" height="${PX_H}">` +
    `<circle cx="${PX_W / 2}" cy="${holeY}" r="${holeR}" fill="none" stroke="#9aa0a6" stroke-width="2" stroke-dasharray="8 6"/>` +
    `</svg>`
  );
  const canvas = sharp({
    create: { width: PX_W, height: PX_H, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
  });
  return canvas
    .composite([{ input: art, left: 0, top: topPad }, { input: svg, left: 0, top: 0 }])
    .png()
    .toBuffer();
}

function drawCropMarks(page, x, y, w, h) {
  const len = 2.5 * MM;
  const c = rgb(0.78, 0.78, 0.78);
  const lw = 0.3;
  const corners = [[x, y, -1, -1], [x + w, y, 1, -1], [x, y + h, -1, 1], [x + w, y + h, 1, 1]];
  for (const [cx, cy, sx, sy] of corners) {
    page.drawLine({ start: { x: cx, y: cy }, end: { x: cx + sx * len, y: cy }, thickness: lw, color: c });
    page.drawLine({ start: { x: cx, y: cy }, end: { x: cx, y: cy + sy * len }, thickness: lw, color: c });
  }
}

/**
 * Rellena un PDF con las piezas de un mismo llavero (`sizeKey`). Las piezas se
 * empaquetan densamente; cada hoja usa `gutterMM`. `fitOverride` fuerza el modo
 * de ajuste (modo AUTO); si es nulo usa args.fit.
 */
async function fillPdf(pdf, pieces, sizeKey, gutterMM, args, missing) {
  const geo = SIZES[sizeKey];
  const pxW = Math.round((geo.w / 25.4) * DPI);
  const pxH = Math.round((geo.h / 25.4) * DPI);
  const fit = args._fitOverride || args.fit;
  const paper = PAPERS[args.paper];
  const cols = Math.max(1, Math.floor((paper.w - 2 * PAGE_MARGIN + gutterMM) / (geo.w + gutterMM)));
  const rows = Math.max(1, Math.floor((paper.h - 2 * PAGE_MARGIN + gutterMM) / (geo.h + gutterMM)));
  const perSheet = cols * rows;
  const gridW = cols * geo.w + (cols - 1) * gutterMM;
  const gridH = rows * geo.h + (rows - 1) * gutterMM;
  const originX = (paper.w - gridW) / 2;
  const originY = (paper.h - gridH) / 2;

  const cache = new Map();
  const embedCached = async (absPath, key) => {
    if (cache.has(key)) return cache.get(key);
    const png = await prepare(absPath, fit, pxW, pxH);
    const img = await pdf.embedPng(png);
    cache.set(key, img);
    return img;
  };

  for (let i = 0; i < pieces.length; i += perSheet) {
    const slice = pieces.slice(i, i + perSheet);
    const page = pdf.addPage([paper.w * MM, paper.h * MM]);
    for (let n = 0; n < slice.length; n++) {
      const { g, side } = slice[n];
      const col = n % cols;
      const rowN = Math.floor(n / cols);
      const x = (originX + col * (geo.w + gutterMM)) * MM;
      const y = (paper.h - originY - (rowN + 1) * geo.h - rowN * gutterMM) * MM;
      const w = geo.w * MM;
      const h = geo.h * MM;
      const rel = side === 'front' ? g.cover.front : g.cover.back;
      const abs = path.join(COVERS, rel.replace(/^\//, ''));
      try {
        const img = await embedCached(abs, side + ':' + rel);
        page.drawImage(img, { x, y, width: w, height: h });
      } catch { missing.push(`${g.id} (${side})`); }
      // 'art' y 'poster' = hoja limpia: sin marcas de corte ni etiquetas.
      if (fit !== 'art' && fit !== 'poster') {
        drawCropMarks(page, x, y, w, h);
        page.drawText(side === 'front' ? g.id : `${g.id} · R`,
          { x: x + 1, y: y - 5, size: 3, color: rgb(0.5, 0.5, 0.5) });
      }
    }
  }
  return Math.ceil(pieces.length / perSheet);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const paper = PAPERS[args.paper];
  if (!paper) throw new Error(`Papel desconocido: ${args.paper} (usa letter|a4)`);
  if (!VALID_FITS.includes(args.fit)) throw new Error(`--fit debe ser ${VALID_FITS.join('|')}`);
  if (!VALID_SIZES.includes(args.size)) throw new Error(`--size debe ser ${VALID_SIZES.join('|')}`);
  if (!['front', 'back', 'both'].includes(args.side)) throw new Error('--side debe ser front|back|both');

  const data = JSON.parse(await fs.readFile(MANIFEST, 'utf8'));
  const needFront = args.side !== 'back';
  const needBack  = args.side !== 'front';

  let selected = data.games.filter((g) => g.pick && g.cover?.front);
  if (args.only) { const s = new Set(args.only); selected = selected.filter((g) => s.has(g.id)); }
  if (args.selection) {
    const selPath = path.join(ROOT, '.data', 'selection.json');
    let ids = [];
    try { ids = JSON.parse(await fs.readFile(selPath, 'utf8')).selected ?? []; }
    catch { console.error(`No se pudo leer ${selPath}.`); process.exit(1); }
    const s = new Set(ids);
    selected = selected.filter((g) => s.has(g.id));
  }
  if (args.count > 0) selected = selected.slice(0, args.count);

  await fs.mkdir(TMP_DIR, { recursive: true });
  await fs.mkdir(OUT_DIR, { recursive: true });

  const missing = [];

  // ── MODO AUTO: agrupa por llavero segun consola, fit por seccion ──────────
  if (args.size === 'auto') {
    const bySize = { old: [], std: [], new: [] };
    for (const g of selected) {
      if (!needFront) continue;
      const k = AUTO_SIZE_MAP[g.platform] || 'std';
      bySize[k].push(g);
    }
    const autoPdf = await PDFDocument.create();
    autoPdf.setTitle('Cover Studio - AUTO por consola');
    const sections = [];
    let globalPage = 1;
    for (const k of AUTO_ORDER) {
      const list = bySize[k];
      if (!list.length) continue;
      const sectionFit = AUTO_FIT_MAP[k] || args.fit;
      args._fitOverride = sectionFit;
      const pieces = list.map((g) => ({ g, side: 'front' }));
      const pages = await fillPdf(autoPdf, pieces, k, GUTTER, args, missing);
      sections.push({
        size: k, w: SIZES[k].w, h: SIZES[k].h, fit: sectionFit,
        count: list.length, pages, fromPage: globalPage, toPage: globalPage + pages - 1,
      });
      globalPage += pages;
    }
    args._fitOverride = null;
    const tag = `auto-${args.paper}`;
    const pPath = path.join(OUT_DIR, `hojas-${tag}.pdf`);
    await fs.writeFile(pPath, await autoPdf.save());
    await fs.rm(TMP_DIR, { recursive: true, force: true });

    if (!sections.length) { console.error('No hay juegos seleccionados con arte.'); process.exit(1); }

    const total = sections.reduce((a, s) => a + s.count, 0);
    const result = { ok: true, auto: true, file: `/print/hojas-${tag}.pdf`, front: `/print/hojas-${tag}.pdf`, back: null, sections, missing };
    await fs.writeFile(path.join(OUT_DIR, 'last.json'), JSON.stringify(result, null, 2));

    console.log('\n=== HOJAS DE IMPRESION (1:1 real, 300 DPI) — AUTO ===');
    console.log(`Papel:    ${paper.label} (${paper.w} x ${paper.h} mm)`);
    for (const s of sections) console.log(`  ${s.size.padEnd(3)} ${s.w}x${s.h}mm [${s.fit}] : ${s.count} pzas, ${s.pages} hoja/s (p${s.fromPage}-${s.toPage})`);
    console.log(`Total:    ${total} piezas`);
    console.log(`\n  PDF:  ${pPath}`);
    if (missing.length) console.log(`\n  Aviso: ${missing.length} sin leer: ${missing.join(', ')}`);
    console.log('\n>>> Imprimir al 100% ("Tamaño real"). NO "ajustar a la página".\n');
    return;
  }

  // ── MODO SIMPLE: un llavero (old|std|new) ─────────────────────────────────
  const size = SIZES[args.size];
  INS_W = size.w; INS_H = size.h;

  const frontGames = needFront ? selected : [];
  const backGames  = needBack  ? selected.filter((g) => g.cover?.back) : [];
  if (!frontGames.length && !backGames.length) {
    console.error('No hay juegos seleccionados con arte.');
    process.exit(1);
  }

  const tag = `${args.size}-${args.paper}-${args.fit}`;

  // ── PAIRED MODE: frente+reverso intercalados en un PDF ──
  if (args.pair) {
    const pieces = [];
    for (const g of selected) {
      pieces.push({ g, side: 'front' });
      if (needBack && g.cover?.back) pieces.push({ g, side: 'back' });
    }
    if (!pieces.length) { console.error('Nada para imprimir.'); process.exit(1); }
    const pairPdf = await PDFDocument.create();
    pairPdf.setTitle(`Cover Studio - Frentes+Reversos intercalados (${args.fit})`);
    const pages = await fillPdf(pairPdf, pieces, args.size, GUTTER, args, missing);
    const pPath = path.join(OUT_DIR, `hojas-${tag}.pdf`);
    await fs.writeFile(pPath, await pairPdf.save());
    await fs.rm(TMP_DIR, { recursive: true, force: true });
    const frontCount = pieces.filter((p) => p.side === 'front').length;
    const backCount = pieces.length - frontCount;
    const result = { ok: true, pair: true, file: `/print/hojas-${tag}.pdf`, front: `/print/hojas-${tag}.pdf`, back: null, frontCount, backCount, pages, missing };
    await fs.writeFile(path.join(OUT_DIR, 'last.json'), JSON.stringify(result, null, 2));
    console.log('\n=== HOJAS DE IMPRESION (1:1 real, 300 DPI) ===');
    console.log(`Modo:        INTERCALADO (cover + reverso si lo tiene)`);
    console.log(`Llavero:     ${args.size} (${INS_W} x ${INS_H} mm)`);
    console.log(`Piezas:      ${pieces.length} (${frontCount} frentes + ${backCount} reversos) en ${pages} hoja/s`);
    console.log(`\n  PDF:  ${pPath}`);
    if (missing.length) console.log(`\n  Aviso: ${missing.length} sin leer: ${missing.join(', ')}`);
    console.log('\n>>> Imprimir al 100% ("Tamaño real"). NO "ajustar a la página".\n');
    return;
  }

  // ── SEPARATE MODE: fronts PDF + backs PDF ──
  const fPath = path.join(OUT_DIR, `frentes-${tag}.pdf`);
  const bPath = path.join(OUT_DIR, `reversos-${tag}.pdf`);
  let frontPages = 0, backPages = 0;
  if (frontGames.length) {
    const frontPdf = await PDFDocument.create();
    frontPdf.setTitle(`Cover Studio - Insertos FRENTES (${args.fit})`);
    frontPages = await fillPdf(frontPdf, frontGames.map((g) => ({ g, side: 'front' })), args.size, GUTTER, args, missing);
    await fs.writeFile(fPath, await frontPdf.save());
  }
  if (backGames.length) {
    const backPdf = await PDFDocument.create();
    backPdf.setTitle(`Cover Studio - Insertos REVERSOS (${args.fit})`);
    backPages = await fillPdf(backPdf, backGames.map((g) => ({ g, side: 'back' })), args.size, GUTTER, args, missing);
    await fs.writeFile(bPath, await backPdf.save());
  }
  await fs.rm(TMP_DIR, { recursive: true, force: true });

  const result = {
    ok: true,
    front: frontGames.length ? `/print/frentes-${tag}.pdf` : null,
    back: backGames.length ? `/print/reversos-${tag}.pdf` : null,
    frontCount: frontGames.length,
    backCount: backGames.length,
    missing,
  };
  await fs.writeFile(path.join(OUT_DIR, 'last.json'), JSON.stringify(result, null, 2));

  const cols = Math.max(1, Math.floor((paper.w - 2 * PAGE_MARGIN + GUTTER) / (INS_W + GUTTER)));
  const rows = Math.max(1, Math.floor((paper.h - 2 * PAGE_MARGIN + GUTTER) / (INS_H + GUTTER)));
  console.log('\n=== HOJAS DE IMPRESION (1:1 real, 300 DPI) ===');
  console.log(`Papel:       ${paper.label} (${paper.w} x ${paper.h} mm)`);
  console.log(`Llavero:     ${args.size}  (${INS_W} x ${INS_H} mm, ratio ${(INS_W / INS_H).toFixed(3)})  @ ${DPI} DPI`);
  console.log(`Grilla:      ${cols} x ${rows} = ${cols * rows} por hoja`);
  console.log(`Ajuste:      ${args.fit}`);
  console.log(`Frentes:     ${frontGames.length} pzas (${frontPages} hoja/s)`);
  console.log(`Reversos:    ${backGames.length} pzas (${backPages} hoja/s)` + (backGames.length ? '' : ' — ningún seleccionado tiene reverso'));
  if (frontGames.length) console.log(`\n  FRENTES:  ${fPath}`);
  if (backGames.length) console.log(`  REVERSOS: ${bPath}`);
  if (missing.length) console.log(`\n  Aviso: ${missing.length} sin leer: ${missing.join(', ')}`);
  console.log('\n>>> Imprimir al 100% ("Tamaño real"). NO "ajustar a la página".\n');
}

main().catch((e) => { console.error(e); process.exit(1); });
