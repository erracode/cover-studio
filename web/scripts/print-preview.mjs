#!/usr/bin/env node
/**
 * print-preview.mjs — genera un PNG de la hoja de frentes para revisar la
 * imposicion en pantalla sin abrir el PDF. Reusa la misma geometria que
 * print-sheets.mjs (28x47mm, grilla centrada, gutter).
 *
 * Uso: node scripts/print-preview.mjs [--count 24] [--paper letter|a4]
 *      [--fit cover|contain] [--page 1]
 * Salida: web/print/preview-<paper>-<fit>.png
 */

import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MANIFEST = path.join(ROOT, 'src', 'data', 'games.json');
const COVERS = path.join(ROOT, 'public');
const OUT_DIR = path.join(ROOT, 'print');

const INS_W = 28, INS_H = 47, GUTTER = 0, PAGE_MARGIN = 0;
const PX_PER_MM = 6; // resolucion del preview (no impresion)
const PAPERS = { letter: { w: 215.9, h: 279.4 }, a4: { w: 210.0, h: 297.0 } };

function parseArgs(argv) {
  const a = { fit: 'cover', paper: 'letter', count: 24, page: 1 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--fit') a.fit = argv[++i];
    else if (k === '--paper') a.paper = argv[++i];
    else if (k === '--count') a.count = parseInt(argv[++i], 10) || 24;
    else if (k === '--page') a.page = parseInt(argv[++i], 10) || 1;
  }
  return a;
}

async function borderColor(absPath) {
  try {
    const { dominant } = await sharp(absPath).resize(40, 50, { fit: 'inside' }).stats();
    return { r: dominant.r, g: dominant.g, b: dominant.b, alpha: 1 };
  } catch { return { r: 20, g: 20, b: 26, alpha: 1 }; }
}

async function tile(absPath, fit, tw, th) {
  const base = sharp(absPath).rotate();
  if (fit === 'cover') return base.resize(tw, th, { fit: 'cover', position: 'attention' }).png().toBuffer();
  if (fit === 'contain') {
    const bg = await borderColor(absPath);
    return base.resize(tw, th, { fit: 'contain', background: bg }).png().toBuffer();
  }
  // window: arte 28x35 (ratio 0.800 exacto) abajo, 8mm arriba (agujero), 4mm abajo.
  const artH = Math.round((tw / 0.8));           // alto natural del arte (ratio 0.8) -> ~35mm
  const topPad = th - artH - Math.round(4 * PX_PER_MM); // 8mm arriba aprox
  const art = await base.resize(tw, artH, { fit: 'cover', position: 'attention' }).png().toBuffer();
  // celda blanca 28x47 con el arte posicionado
  const canvas = sharp({ create: { width: tw, height: th, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } });
  const holeY = Math.round(4.5 * PX_PER_MM);     // centro del agujero a ~4.5mm del top
  const holeR = Math.round(1.6 * PX_PER_MM);
  const svg = Buffer.from(
    `<svg width="${tw}" height="${th}">` +
    `<circle cx="${tw / 2}" cy="${holeY}" r="${holeR}" fill="none" stroke="#9aa0a6" stroke-width="1.2" stroke-dasharray="4 3"/>` +
    `</svg>`
  );
  return await canvas
    .composite([{ input: art, left: 0, top: topPad }, { input: svg, left: 0, top: 0 }])
    .png().toBuffer();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const paper = PAPERS[args.paper] || PAPERS.letter;
  const data = JSON.parse(await fs.readFile(MANIFEST, 'utf8'));
  let games = data.games.filter((g) => g.pick && g.cover?.front && g.cover?.back);
  if (args.count > 0) games = games.slice(0, args.count);

  const cols = Math.floor((paper.w - 2 * PAGE_MARGIN + GUTTER) / (INS_W + GUTTER));
  const rows = Math.floor((paper.h - 2 * PAGE_MARGIN + GUTTER) / (INS_H + GUTTER));
  const perSheet = cols * rows;

  const start = (args.page - 1) * perSheet;
  const slice = games.slice(start, start + perSheet);
  if (!slice.length) { console.error('Pagina vacia'); process.exit(1); }

  const canvasW = Math.round(paper.w * PX_PER_MM);
  const canvasH = Math.round(paper.h * PX_PER_MM);
  const tw = Math.round(INS_W * PX_PER_MM);
  const th = Math.round(INS_H * PX_PER_MM);
  const gutter = Math.round(GUTTER * PX_PER_MM);

  const gridW = cols * tw + (cols - 1) * gutter;
  const gridH = rows * th + (rows - 1) * gutter;
  const ox = Math.round((canvasW - gridW) / 2);
  const oy = Math.round((canvasH - gridH) / 2);

  const composites = [];
  for (let n = 0; n < slice.length; n++) {
    const g = slice[n];
    const col = n % cols;
    const rowN = Math.floor(n / cols);
    const left = ox + col * (tw + gutter);
    const top = oy + rowN * (th + gutter);
    try {
      const png = await tile(path.join(COVERS, g.cover.front.replace(/^\//, '')), args.fit, tw, th);
      composites.push({ input: png, left, top });
      // borde fino para ver el corte
      const border = await sharp({ create: { width: tw, height: th, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: Buffer.from(`<svg width="${tw}" height="${th}"><rect x="0.5" y="0.5" width="${tw - 1}" height="${th - 1}" fill="none" stroke="#e5e5e5" stroke-width="1"/></svg>`), left: 0, top: 0 }])
        .png().toBuffer();
      composites.push({ input: border, left, top });
    } catch (e) { /* skip */ }
  }

  const outPath = path.join(OUT_DIR, `preview-${args.paper}-${args.fit}.png`);
  await fs.mkdir(OUT_DIR, { recursive: true });
  await sharp({ create: { width: canvasW, height: canvasH, channels: 3, background: { r: 255, g: 255, b: 255 } } })
    .composite(composites)
    .png()
    .toFile(outPath);

  console.log(`Preview: ${outPath}`);
  console.log(`Pagina ${args.page}: ${slice.length}/${perSheet} piezas | ${canvasW}x${canvasH}px | ${cols}x${rows}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
