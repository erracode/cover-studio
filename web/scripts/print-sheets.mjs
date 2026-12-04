#!/usr/bin/env node
/**
 * print-sheets.mjs — hojas de imposicion 1:1 (mm reales) para imprimir los
 * insertos de los llaveros de acrilico.
 *
 * Cada inserto es una hijita fisica que va DENTRO del acrilico:
 *   28 mm de ancho x 47 mm de alto, doble cara.
 *
 * Frente y reverso son piezas fisicas separadas (una entra adelante, otra atras),
 * asi que generamos DOS PDFs: hojas de frentes y hojas de reversos. No hay
 * duplex ni alineacion espejada: recortas, colocas, listo.
 *
 * Cada imagen se pre-procesa con sharp al ratio EXACTO 28:47 antes de meterla
 * en el PDF, con dos modos:
 *   --fit cover    (default) recorta al centro para LLENAR el inserto (sin barras).
 *   --fit contain  mete el arte completo y rellena los bordes con un color
 *                  dominante tomado de la propia caratula (sin marco blanco feo).
 *   --fit art      la imagen ES la pieza: arte completo (NUNCA recortado)
 *                  centrado sobre blanco en la celda 28x47.
 *   --fit fill     version A: LLENA la ventana 28x47 escalando el arte hasta
 *                  cubrir todo el alto y recortando ~27% de los costados (sin
 *                  barras blancas). Para llaveros que deben llenar la pieza.
 *   --side front|back|both   que lados generar (default: both).
 *
 * Uso:
 *   node scripts/print-sheets.mjs                 # todos (front+back), Carta, cover
 *   node scripts/print-sheets.mjs --count 24      # solo los primeros 24
 *   node scripts/print-sheets.mjs --paper a4
 *   node scripts/print-sheets.mjs --fit contain
 *   node scripts/print-sheets.mjs --only mgs3,skyrim,elden-ring
 *   node scripts/print-sheets.mjs --fit art --side front
 *   node scripts/print-sheets.mjs --fit fill --side front
 *
 * Salida: web/print/frentes-<paper>-<fit>.pdf y reversos-<paper>-<fit>.pdf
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
//   old: llavero viejo, slot 28x47mm (ratio 0.596, muy alto).
//   new: llavero NUEVO, slot 32x46mm (ratio 0.696 -> casi igual a posters 2:3
//        y caratulas PS4/PS5; el arte entra con recorte minimo).
const SIZES = {
  old: { w: 28, h: 47 },
  new: { w: 32, h: 46 },
};
const DEFAULT_SIZE = 'new';

const GUTTER = 0;     // piezas pegadas: cortas directo sobre la linea (mm)
const PAGE_MARGIN = 0; // la grilla centrada deja los minimos de la hoja sola

// Resolucion de impresion: 300 DPI sobre el inserto real.
const DPI = 300;

// Estas se reasignan en main() segun --size (let, no const).
let INS_W = SIZES[DEFAULT_SIZE].w; // mm
let INS_H = SIZES[DEFAULT_SIZE].h; // mm
let PX_W = Math.round((INS_W / 25.4) * DPI);
let PX_H = Math.round((INS_H / 25.4) * DPI);
// Modo art: la imagen ES la pieza (arte completo, sin zona de agujero ni marcas).
const ART_H_MM = 35; // solo aplica al llavero viejo (window); obsoleto en el nuevo
const PX_ART_H = Math.round((ART_H_MM / 25.4) * DPI); // ~414px

const PAPERS = {
  letter: { w: 215.9, h: 279.4, label: 'Carta' },
  a4: { w: 210.0, h: 297.0, label: 'A4' },
};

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

/** Color promedio de los bordes de la imagen (para rellenar en modo contain). */
async function borderColor(absPath) {
  try {
    const { dominant } = await sharp(absPath).resize(40, 50, { fit: 'inside' }).stats();
    const { r, g, b } = dominant;
    return { r: r / 255, g: g / 255, b: b / 255 };
  } catch {
    return { r: 0.08, g: 0.08, b: 0.1 };
  }
}

/** Pre-procesa una caratula al ratio exacto del inserto y devuelve un PNG buffer. */
async function prepare(absPath, fit) {
  const base = sharp(absPath).rotate(); // respeta EXIF
  if (fit === 'cover') {
    return base
      .resize(PX_W, PX_H, { fit: 'cover', position: 'attention' }) // recorta al centro con foco
      .png()
      .toBuffer();
  }
  if (fit === 'window') return prepareWindow(absPath);
  if (fit === 'art') {
    // Arte completo, centrado sobre blanco. A 28mm de ancho una caratula
    // 750x938 mide ~35mm: quedan ~6mm blancos arriba y abajo en la celda 47mm.
    return base
      .resize(PX_W, PX_H, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } })
      .png()
      .toBuffer();
  }
  if (fit === 'fill') {
    // Version A: llena la ventana 28x47 COMPLETA escalando el arte hasta cubrir
    // todo el alto y recortando los costados que sobran (sin barras blancas).
    // El arte (ratio 0.8) es mas ancho que la celda (ratio 0.596): a 47mm de
    // alto sobra ancho -> se recorta ~27% horizontal, centrado con foco.
    return base
      .resize(PX_W, PX_H, { fit: 'cover', position: 'attention' })
      .png()
      .toBuffer();
  }
  if (fit === 'stretch') {
    // ESTIRADO: deforma el arte para llenar la celda 28x47 SIN recortar nada.
    // Fuerza ambos ejes al tamano final (ignoreAspectRatio). El arte (ratio 0.8)
    // se estira ~+34% vertical: nada se pierde, pero rostros/titulos se alargan.
    return base
      .resize(PX_W, PX_H, { fit: 'fill' })
      .png()
      .toBuffer();
  }
  if (fit === 'poster') {
    // POSTER LIMPIO: llena el slot completo (cover, recorta lo minimo) SIN
    // marcas de corte ni texto: la hoja sale solo con el arte, lista para cortar
    // por las lineas fisicas. Ideal para posters de peliculas / covers PS4+.
    return base
      .resize(PX_W, PX_H, { fit: 'cover', position: 'attention' })
      .png()
      .toBuffer();
  }
  // contain: arte completo + relleno de color dominante
  const { r, g, b } = await borderColor(absPath);
  const bg = { r: Math.round(r * 255), g: Math.round(g * 255), b: Math.round(b * 255), alpha: 1 };
  return base
    .resize(PX_W, PX_H, { fit: 'contain', background: bg })
    .png()
    .toBuffer();
}

/**
 * window: inserto fisico 28x47 con zona blanca arriba para el agujero.
 * Arte 28x35 (ratio 0.800 EXACTO de las caratulas 750x938: cero recorte).
 * 8mm arriba (agujero + anilla) + 35mm arte + 4mm abajo = 47mm.
 * Cercle punteado marca donde va el agujero (~4.5mm del borde superior).
 */
async function prepareWindow(absPath) {
  const artH = Math.round(PX_W / 0.8); // alto natural del arte ~414px (~35mm)
  const bottomPad = Math.round((4 / 25.4) * DPI); // 4mm
  const topPad = PX_H - artH - bottomPad; // ~8mm de zona de agujero
  const art = await sharp(absPath)
    .rotate()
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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const paper = PAPERS[args.paper];
  if (!paper) throw new Error(`Papel desconocido: ${args.paper} (usa letter|a4)`);
  // Resolver tamano de llavero ANTES de usar INS_W/INS_H/PX_*.
  const size = SIZES[args.size];
  if (!size) throw new Error(`Llavero desconocido: ${args.size} (usa old|new)`);
  INS_W = size.w; INS_H = size.h;
  PX_W = Math.round((INS_W / 25.4) * DPI);
  PX_H = Math.round((INS_H / 25.4) * DPI);
  if (!['cover', 'contain', 'window', 'art', 'fill', 'stretch', 'poster'].includes(args.fit)) throw new Error('--fit debe ser cover|contain|window|art|fill|stretch|poster');

  if (!['front', 'back', 'both'].includes(args.side)) throw new Error('--side debe ser front|back|both');

  const data = JSON.parse(await fs.readFile(MANIFEST, 'utf8'));
  const needFront = args.side !== 'back';
  const needBack  = args.side !== 'front';

  // Selected games (all have a front). `--only` comes from the UI (localStorage).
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

  // Front sheet: everyone. Back sheet: only those that actually have a back.
  const frontGames = needFront ? selected : [];
  const backGames  = needBack  ? selected.filter((g) => g.cover?.back) : [];

  if (!frontGames.length && !backGames.length) {
    console.error('No hay juegos seleccionados con arte.');
    process.exit(1);
  }

  const cols = Math.floor((paper.w - 2 * PAGE_MARGIN + GUTTER) / (INS_W + GUTTER));
  const rows = Math.floor((paper.h - 2 * PAGE_MARGIN + GUTTER) / (INS_H + GUTTER));
  const perSheet = cols * rows;

  const gridW = cols * INS_W + (cols - 1) * GUTTER;
  const gridH = rows * INS_H + (rows - 1) * GUTTER;
  const originX = (paper.w - gridW) / 2;
  const originY = (paper.h - gridH) / 2;

  await fs.mkdir(TMP_DIR, { recursive: true });
  await fs.mkdir(OUT_DIR, { recursive: true });

  const missing = [];

  // Draw a flat list of {game, side} pieces onto a PDF, packed densely.
  // Each piece = 28x47mm cell; art mode draws no crop marks/labels.
  async function fillPdf(pdf, pieces) {
    const cache = new Map();
    const embedCached = async (absPath, key) => {
      if (cache.has(key)) return cache.get(key);
      const png = await prepare(absPath, args.fit);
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
        const x = (originX + col * (INS_W + GUTTER)) * MM;
        const y = (paper.h - originY - (rowN + 1) * INS_H - rowN * GUTTER) * MM;
        const w = INS_W * MM;
        const h = INS_H * MM;
        const rel = side === 'front' ? g.cover.front : g.cover.back;
        const abs = path.join(COVERS, rel.replace(/^\//, ''));
        try {
          const img = await embedCached(abs, side + ':' + rel);
          page.drawImage(img, { x, y, width: w, height: h });
        } catch { missing.push(`${g.id} (${side})`); }
        // 'art' y 'poster' = hoja limpia: sin marcas de corte ni etiquetas.
        if (args.fit !== 'art' && args.fit !== 'poster') {
          drawCropMarks(page, x, y, w, h);
          page.drawText(side === 'front' ? g.id : `${g.id} · R`,
            { x: x + 1, y: y - 5, size: 3, color: rgb(0.5, 0.5, 0.5) });
        }
      }
    }
    return Math.ceil(pieces.length / perSheet);
  }

  const tag = `${args.size}-${args.paper}-${args.fit}`;

  // ── PAIRED MODE: one PDF, each cover immediately followed by its back ──
  // Order per game: front then back (if it has one). Sequence flows across
  // rows exactly like reading a sheet: A-frente, A-reverso, B-frente, ...
  if (args.pair) {
    const pieces = [];
    for (const g of selected) {
      pieces.push({ g, side: 'front' });
      if (needBack && g.cover?.back) pieces.push({ g, side: 'back' });
    }
    if (!pieces.length) { console.error('Nada para imprimir.'); process.exit(1); }
    const pairPdf = await PDFDocument.create();
    pairPdf.setTitle(`Cover Studio - Frentes+Reversos intercalados (${args.fit})`);
    const pages = await fillPdf(pairPdf, pieces);
    const pPath = path.join(OUT_DIR, `hojas-${tag}.pdf`);
    await fs.writeFile(pPath, await pairPdf.save());
    await fs.rm(TMP_DIR, { recursive: true, force: true });

    const frontCount = pieces.filter((p) => p.side === 'front').length;
    const backCount = pieces.length - frontCount;
    const result = {
      ok: true,
      pair: true,
      file: `/print/hojas-${tag}.pdf`,
      front: `/print/hojas-${tag}.pdf`,
      back: null,
      frontCount, backCount, pages, missing,
    };
    await fs.writeFile(path.join(OUT_DIR, 'last.json'), JSON.stringify(result, null, 2));

    console.log('\n=== HOJAS DE IMPRESION (1:1 real, 300 DPI) ===');
    console.log(`Modo:        INTERCALADO (cover + reverso si lo tiene)`);
    console.log(`Papel:       ${paper.label} (${paper.w} x ${paper.h} mm)`);
    console.log(`Grilla:      ${cols} x ${rows} = ${perSheet} por hoja`);
    console.log(`Piezas:      ${pieces.length} (${frontCount} frentes + ${backCount} reversos) en ${pages} hoja/s`);
    console.log(`\n  PDF:  ${pPath}`);
    if (missing.length) console.log(`\n  Aviso: ${missing.length} sin leer: ${missing.join(', ')}`);
    console.log('\n>>> Imprimir al 100% ("Tamaño real"). NO "ajustar a la página".\n');
    return;
  }

  // ── SEPARATE MODE (default): fronts PDF + backs PDF ──
  const fPath = path.join(OUT_DIR, `frentes-${tag}.pdf`);
  const bPath = path.join(OUT_DIR, `reversos-${tag}.pdf`);
  let frontPages = 0, backPages = 0;

  if (frontGames.length) {
    const frontPdf = await PDFDocument.create();
    frontPdf.setTitle(`Cover Studio - Insertos FRENTES (${args.fit})`);
    frontPages = await fillPdf(frontPdf, frontGames.map((g) => ({ g, side: 'front' })));
    await fs.writeFile(fPath, await frontPdf.save());
  }
  if (backGames.length) {
    const backPdf = await PDFDocument.create();
    backPdf.setTitle(`Cover Studio - Insertos REVERSOS (${args.fit})`);
    backPages = await fillPdf(backPdf, backGames.map((g) => ({ g, side: 'back' })));
    await fs.writeFile(bPath, await backPdf.save());
  }
  await fs.rm(TMP_DIR, { recursive: true, force: true });

  // Machine-readable result for the dev endpoint to read back.
  const result = {
    ok: true,
    front: frontGames.length ? `/print/frentes-${tag}.pdf` : null,
    back: backGames.length ? `/print/reversos-${tag}.pdf` : null,
    frontCount: frontGames.length,
    backCount: backGames.length,
    missing,
  };
  await fs.writeFile(path.join(OUT_DIR, 'last.json'), JSON.stringify(result, null, 2));

  console.log('\n=== HOJAS DE IMPRESION (1:1 real, 300 DPI) ===');
  console.log(`Papel:       ${paper.label} (${paper.w} x ${paper.h} mm)`);
  console.log(`Llavero:     ${args.size}  (${INS_W} x ${INS_H} mm, ratio ${(INS_W / INS_H).toFixed(3)})  @ ${DPI} DPI = ${PX_W}x${PX_H}px`);
  console.log(`Grilla:      ${cols} x ${rows} = ${perSheet} por hoja`);
  console.log(`Ajuste:      ${args.fit}`);
  console.log(`Frentes:     ${frontGames.length} pzas (${frontPages} hoja/s)`);
  console.log(`Reversos:    ${backGames.length} pzas (${backPages} hoja/s)` + (backGames.length ? '' : ' — ningún seleccionado tiene reverso'));
  if (frontGames.length) console.log(`\n  FRENTES:  ${fPath}`);
  if (backGames.length) console.log(`  REVERSOS: ${bPath}`);
  if (missing.length) console.log(`\n  Aviso: ${missing.length} sin leer: ${missing.join(', ')}`);
  console.log('\n>>> Imprimir al 100% ("Tamaño real"). NO "ajustar a la página".\n');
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

main().catch((e) => { console.error(e); process.exit(1); });
