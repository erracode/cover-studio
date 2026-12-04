// @ts-check
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

/** Read a key from process.env or the repo-root .env (no dotenv dependency).
 * @param {string} key */
function readEnv(key) {
  if (process.env[key]) return process.env[key];
  try {
    const envPath = path.join(process.cwd(), '..', '.env');
    const txt = fs.readFileSync(envPath, 'utf8');
    for (const line of txt.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (m && m[1] === key) return m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* no .env */ }
  return '';
}

/** Read a JSON request body (rejects on malformed JSON).
 * @param {import('node:http').IncomingMessage} req */
function readJson(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (/** @type {string} */ c) => { body += c; });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } });
  });
}

/** Read the raw request body as a Buffer.
 * @param {import('node:http').IncomingMessage} req */
function readRaw(req) {
  return new Promise((resolve) => {
    /** @type {Buffer[]} */
    const chunks = [];
    req.on('data', (/** @type {Buffer} */ c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

/** filesystem-safe, lowercase, dash slug from a title.
 * @param {string} s */
function slugify(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/**
 * Aviso de proporcion al subir una portada. El arte ideal es vertical (~0.80
 * ancho/alto, como el llavero). Una imagen muy horizontal queda con bandas
 * grandes arriba/abajo al normalizarla (contain sobre 750x938, sin recorte).
 * NO bloquea la subida: solo devuelve un texto de advertencia (o null).
 * @param {number|undefined} w @param {number|undefined} h
 * @returns {string|null}
 */
function ratioWarning(w, h) {
  if (!w || !h) return null;
  const ratio = w / h; // <1 = vertical, >1 = horizontal
  if (ratio < 0.55) {
    return 'Imagen muy horizontal: va a quedar con bandas grandes arriba/abajo. Elegí una portada vertical.';
  }
  if (ratio < 0.70) {
    return 'Imagen algo ancha: puede quedar con bandas laterales finas. Ideal una portada vertical (~0.8).';
  }
  return null;
}

/** Read + parse the manifest (web/src/data/games.json).
 * @param {string} ROOT */
function readManifest(ROOT) {
  const p = path.join(ROOT, 'src', 'data', 'games.json');
  return { path: p, data: JSON.parse(fs.readFileSync(p, 'utf8')) };
}

/** Atomic write: temp file + rename so the content loader never reads a
 * half-truncated games.json mid-write.
 * @param {string} filePath @param {any} data */
function writeManifestAtomic(filePath, data) {
  data.updatedAt = new Date().toISOString().slice(0, 10);
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

/** Run the Python scraper for a set of game ids. Resolves with stdout tail.
 * @param {string} ROOT @param {string[]} ids */
function runScraper(ROOT, ids) {
  return new Promise((resolve, reject) => {
    const scraperDir = path.join(ROOT, '..', 'scraper');
    const args = ['pipeline.py', '--only', ids.join(',')];
    // `py` launcher is the most portable on Windows; fall back handled by caller.
    execFile('py', args, { cwd: scraperDir, windowsHide: true, timeout: 240000 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || stdout || String(err)));
        else resolve(stdout);
      });
  });
}

/**
 * Cover Fixer bridge (dev-only):
 *  - POST /api/cover/search Ã¢â€ â€™ SteamGridDB autocomplete + vertical grids for a
 *                            game title. Returns { games:[...], grids:[...] }
 *                            for a single game selection, or autocomplete only.
 *  - POST /api/cover/pick   Ã¢â€ â€™ download one grid, normalize to 750x938 (contain,
 *                            white) with sharp, write <id>/front.jpg, and patch
 *                            games.json's cover{front,source,sourceUrl,externalId}.
 * Reuses the SAME contain-normalization as the Python scraper (one geometry).
 */
function coverFixer() {
  const ROOT = process.cwd();
  const SGDB = 'https://www.steamgriddb.com/api/v2';

  return {
    name: 'cover-fixer',
    /** @param {import('vite').ViteDevServer} server */
    configureServer(server) {
      // SteamGridDB autocomplete (find the game id for a title).
      server.middlewares.use('/api/cover/search', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false}'); return; }
        const key = readEnv('SGDB_API_KEY');
        if (!key) {
          res.end(JSON.stringify({ ok: false, error: 'SGDB_API_KEY missing in .env' }));
          return;
        }
        const { gameId } = await readJson(req);
        const q = String(gameId || '').trim();
        if (!q) { res.end(JSON.stringify({ ok: false, error: 'gameId required' })); return; }
        try {
          const r = await fetch(`${SGDB}/search/autocomplete/${encodeURIComponent(q)}`, {
            headers: { Authorization: `Bearer ${key}` },
          });
          const payload = await r.json();
          const games = Array.isArray(payload?.data) ? payload.data : [];
          res.end(JSON.stringify({ ok: true, games }));
        } catch (e) {
          res.statusCode = 502;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
        }
      });

      // SteamGridDB vertical grids for a specific game id.
      server.middlewares.use('/api/cover/grids', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false}'); return; }
        const key = readEnv('SGDB_API_KEY');
        if (!key) { res.end(JSON.stringify({ ok: false, error: 'SGDB_API_KEY missing in .env' })); return; }
        const { sgdbId } = await readJson(req);
        if (!sgdbId) { res.end(JSON.stringify({ ok: false, error: 'sgdbId required' })); return; }
        try {
          const url = `${SGDB}/grids/game/${encodeURIComponent(sgdbId)}?types=static&nsfw=false&humor=false`;
          const r = await fetch(url, { headers: { Authorization: `Bearer ${key}` } });
          const payload = await r.json();
          const all = Array.isArray(payload?.data) ? payload.data : [];
          const grids = all
            .filter((/** @type {any} */ g) => g.height > g.width)
            .sort((/** @type {any} */ a, /** @type {any} */ b) =>
              (b.width * b.height) - (a.width * a.height) || b.width - a.width);
          res.end(JSON.stringify({ ok: true, grids }));
        } catch (e) {
          res.statusCode = 502;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
        }
      });

      // Pick a grid Ã¢â€ â€™ normalize Ã¢â€ â€™ write file + patch games.json.
      server.middlewares.use('/api/cover/pick', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false}'); return; }
        const { gameId, url, sgdbId, matchedTitle } = await readJson(req);
        if (!gameId || !url) { res.end(JSON.stringify({ ok: false, error: 'gameId and url required' })); return; }
        if (!/^https?:\/\//.test(url)) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: 'bad url' })); return; }
        if (!/^[a-z0-9-]+$/i.test(gameId)) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: 'bad gameId' })); return; }
        try {
          const { default: sharp } = await import('sharp');
          const imgRes = await fetch(url);
          if (!imgRes.ok) throw new Error(`download ${imgRes.status}`);
          const buf = Buffer.from(await imgRes.arrayBuffer());
          const outDir = path.join(ROOT, 'public', 'covers', gameId);
          fs.mkdirSync(outDir, { recursive: true });
          const outPath = path.join(outDir, 'front.jpg');
          // Same geometry as scraper/normalize.py: contain onto white, never crop.
          await sharp(buf)
            .resize(750, 938, { fit: 'contain', background: { r: 255, g: 255, b: 255 } })
            .jpeg({ quality: 92 })
            .toFile(outPath);

          // Patch the manifest in place.
          const manifestPath = path.join(ROOT, 'src', 'data', 'games.json');
          const data = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          const game = (data.games || []).find((/** @type {any} */ g) => g.id === gameId);
          if (!game) throw new Error('game not in manifest');
          game.status = 'ok';
          game.cover = {
            ...(game.cover || {}),
            front: `covers/${gameId}/front.jpg`,
            source: 'steamgriddb',
            sourceUrl: url,
            externalId: sgdbId != null ? String(sgdbId) : undefined,
            matchedTitle: matchedTitle || undefined,
            fetchedAt: new Date().toISOString().slice(0, 19),
          };
          Object.keys(game.cover).forEach((k) => game.cover[k] === undefined && delete game.cover[k]);
          data.updatedAt = new Date().toISOString().slice(0, 10);
          // Atomic write: write a temp file then rename, so Astro's content
          // loader never reads a half-truncated games.json mid-write.
          const tmp = manifestPath + '.tmp';
          fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
          fs.renameSync(tmp, manifestPath);

          res.end(JSON.stringify({ ok: true, front: `/${`covers/${gameId}/front.jpg`}?t=${Date.now()}` }));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
        }
      });

      // Upload a local image â†’ normalize â†’ write front OR back + patch games.json.
      // Accepts the raw bytes in the body; the file type and side come from the
      // query string (?side=front|back). Keeps the body small & dependency-free.
      server.middlewares.use('/api/cover/upload', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false}'); return; }
        const u = new URL(req.url || '/', 'http://localhost');
        const gameId = u.searchParams.get('gameId') || '';
        const side = u.searchParams.get('side') === 'back' ? 'back' : 'front';
        if (!/^[a-z0-9-]+$/i.test(gameId)) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: 'bad gameId' })); return; }
        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const buf = Buffer.concat(chunks);
          const bad = (/** @type {string} */ msg) => Object.assign(new Error(msg), { status: 400 });
          if (!buf.length) throw bad('empty upload');
          if (buf.length > 25 * 1024 * 1024) throw bad('file too large (max 25MB)');
          const { default: sharp } = await import('sharp');
          // Validate it is actually decodable (rejects non-images early).
          let meta;
          try { meta = await sharp(buf).metadata(); }
          catch { throw bad('esto no es una imagen vÃ¡lida (JPG/PNG)'); }
          const ratioWarn = ratioWarning(meta?.width, meta?.height);
          const outDir = path.join(ROOT, 'public', 'covers', gameId);
          fs.mkdirSync(outDir, { recursive: true });
          const fileName = side === 'back' ? 'back.jpg' : 'front.jpg';
          // Same geometry as scraper/normalize.py: contain onto white, never crop.
          await sharp(buf)
            .resize(750, 938, { fit: 'contain', background: { r: 255, g: 255, b: 255 } })
            .jpeg({ quality: 92 })
            .toFile(path.join(outDir, fileName));

          const manifestPath = path.join(ROOT, 'src', 'data', 'games.json');
          const data = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          const game = (data.games || []).find((/** @type {any} */ g) => g.id === gameId);
          if (!game) throw new Error('game not in manifest');
          game.status = 'ok';
          const cover = { ...(game.cover || {}), [`${side}`]: `covers/${gameId}/${fileName}` };
          cover.source = 'upload';
          cover[side === 'back' ? 'backSource' : 'sourceUrl'] = 'upload';
          cover.fetchedAt = new Date().toISOString().slice(0, 19);
          game.cover = cover;
          Object.keys(game.cover).forEach((k) => game.cover[k] === undefined && delete game.cover[k]);
          data.updatedAt = new Date().toISOString().slice(0, 10);
          const tmp = manifestPath + '.tmp';
          fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
          fs.renameSync(tmp, manifestPath);

          res.end(JSON.stringify({ ok: true, side, warning: ratioWarn, url: `/${`covers/${gameId}/${fileName}`}?t=${Date.now()}` }));
        } catch (e) {
          const err = /** @type {any} */ (e);
          res.statusCode = err && err.status === 400 ? 400 : 500;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
        }
      });

      // Bulk upload → normalize each → write front/back for N games + patch
      // games.json ONCE at the end (atomic). Body is JSON (raw bytes won't scale
      // to N files):
      //   { items: [{ gameId, side:'front'|'back', dataBase64 }] }
      // `dataBase64` is the raw image (data: prefix already stripped by client,
      // but we strip it again defensively). One bad file does not abort the
      // batch: it is reported per-item. Caps: >40 items or ~60MB body rejected.
      server.middlewares.use('/api/cover/bulk-upload', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false}'); return; }
        const MAX_BODY = 60 * 1024 * 1024;
        const MAX_ITEMS = 40;
        /** @type {Buffer[]} */
        const chunks = [];
        let total = 0;
        try {
          for await (const chunk of req) {
            total += /** @type {Buffer} */ (chunk).length;
            if (total > MAX_BODY) {
              res.statusCode = 413;
              res.end(JSON.stringify({ ok: false, error: 'lote demasiado grande (máx ~60MB)' }));
              return;
            }
            chunks.push(/** @type {Buffer} */ (chunk));
          }
        } catch (e) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
          return;
        }
        let body = /** @type {any} */ ({});
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
        catch { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: 'JSON inválido' })); return; }
        const items = Array.isArray(body?.items) ? body.items : [];
        if (!items.length) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: 'items requerido' })); return; }
        if (items.length > MAX_ITEMS) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: `demasiados archivos (máx ${MAX_ITEMS})` }));
          return;
        }
        try {
          const { default: sharp } = await import('sharp');
          const { path: manifestPath, data } = readManifest(ROOT);
          const byId = new Map((data.games || []).map((/** @type {any} */ g) => [g.id, g]));
          /** @type {any[]} */
          const results = [];
          let changed = false;

          for (const it of items) {
            const gameId = String(it?.gameId || '');
            const side = it?.side === 'back' ? 'back' : 'front';
            try {
              if (!/^[a-z0-9-]+$/i.test(gameId)) throw new Error('gameId inválido');
              const game = byId.get(gameId);
              if (!game) throw new Error('juego no está en el manifiesto');
              const b64 = String(it?.dataBase64 || '').replace(/^data:[^,]*;base64,/, '');
              if (!b64) throw new Error('imagen vacía');
              const buf = Buffer.from(b64, 'base64');
              if (!buf.length) throw new Error('imagen vacía');
              if (buf.length > 25 * 1024 * 1024) throw new Error('archivo demasiado grande (máx 25MB)');
              let bmeta;
              try { bmeta = await sharp(buf).metadata(); }
              catch { throw new Error('no es una imagen válida (JPG/PNG)'); }
              const bRatioWarn = ratioWarning(bmeta?.width, bmeta?.height);
              const outDir = path.join(ROOT, 'public', 'covers', gameId);
              fs.mkdirSync(outDir, { recursive: true });
              const fileName = side === 'back' ? 'back.jpg' : 'front.jpg';
              // Same geometry as scraper/normalize.py: contain onto white, never crop.
              await sharp(buf)
                .resize(750, 938, { fit: 'contain', background: { r: 255, g: 255, b: 255 } })
                .jpeg({ quality: 92 })
                .toFile(path.join(outDir, fileName));

              game.status = 'ok';
              const cover = { ...(game.cover || {}), [side]: `covers/${gameId}/${fileName}` };
              cover.source = 'upload';
              cover[side === 'back' ? 'backSource' : 'sourceUrl'] = 'upload';
              cover.fetchedAt = new Date().toISOString().slice(0, 19);
              game.cover = cover;
              Object.keys(game.cover).forEach((k) => game.cover[k] === undefined && delete game.cover[k]);
              changed = true;
              results.push({ gameId, side, ok: true, warning: bRatioWarn, url: `/${`covers/${gameId}/${fileName}`}?t=${Date.now()}` });
            } catch (e) {
              results.push({ gameId, side, ok: false, error: String(e instanceof Error ? e.message : e) });
            }
          }

          // Patch the manifest ONCE, only if at least one item succeeded.
          if (changed) writeManifestAtomic(manifestPath, data);
          res.end(JSON.stringify({ ok: true, results }));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
        }
      });

      // Add ONE game. Body: { title, platform, year?, franchise?, category?,
      // backExpected?, search?, scrape? }. Creates a pending entry; optionally
      // runs the Python scraper for it and returns the resulting statuses.
      server.middlewares.use('/api/games/add', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false}'); return; }
        const body = await readJson(req);
        const title = String(body.title || '').trim();
        const platform = String(body.platform || '').trim().toUpperCase();
        if (!title || !platform) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: 'title y platform son obligatorios' })); return; }
        try {
          const { path: mPath, data } = readManifest(ROOT);
          const baseId = slugify(title);
          let id = baseId || 'game';
          let n = 2;
          const taken = new Set((data.games || []).map((/** @type {any} */ g) => g.id));
          while (taken.has(id)) id = `${baseId}-${n++}`;
          const game = {
            id,
            title,
            franchise: String(body.franchise || title.split(':')[0]).trim() || title,
            platform,
            year: Number(body.year) || new Date().getFullYear(),
            region: 'us',
            category: body.category || 'western',
            backExpected: body.backExpected || 'maybe',
            search: Array.isArray(body.search) && body.search.length ? body.search : [title],
            pick: true,
            status: 'pending',
          };
          data.games.push(game);
          writeManifestAtomic(mPath, data);

          // Scrape in the BACKGROUND so the HTTP response is instant. The
          // pipeline patches games.json itself when it finishes; the next page
          // reload shows the art. Errors are logged, not surfaced to the user.
          if (body.scrape !== false) {
            runScraper(ROOT, [id]).catch((e) =>
              console.error('[games/add] scraper failed:', e instanceof Error ? e.message : e));
          }
          res.end(JSON.stringify({ ok: true, id }));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
        }
      });

      // ── Películas (TMDB) ──────────────────────────────────────────────────
      // POST /api/movies/search → proxy de la búsqueda de TMDB. Body: { query }
      // Devuelve { ok, results:[{ id, title, year, posterUrl, overview }] }.
      server.middlewares.use('/api/movies/search', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false}'); return; }
        const key = readEnv('TMDB_API_KEY');
        if (!key) { res.end(JSON.stringify({ ok: false, error: 'TMDB_API_KEY missing in .env' })); return; }
        const { query } = await readJson(req);
        const q = String(query || '').trim();
        if (!q) { res.end(JSON.stringify({ ok: false, error: 'query required' })); return; }
        // Títulos y pósters en INGLÉS (el usuario prefiere inglés).
        const doSearch = async (/** @type {string} */ language) => {
          const url = `https://api.themoviedb.org/3/search/movie?query=${encodeURIComponent(q)}&language=${language}&api_key=${encodeURIComponent(key)}`;
          const r = await fetch(url);
          const payload = await r.json();
          return Array.isArray(payload?.results) ? payload.results : [];
        };
        try {
          let raw = await doSearch('en-US');
          const results = raw.slice(0, 12).map((/** @type {any} */ m) => ({
            id: m.id,
            title: m.title || m.original_title || '',
            year: (m.release_date || '').slice(0, 4) || undefined,
            posterUrl: m.poster_path ? `https://image.tmdb.org/t/p/w342${m.poster_path}` : undefined,
            overview: m.overview || '',
          }));
          res.end(JSON.stringify({ ok: true, results }));
        } catch (e) {
          res.statusCode = 502;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
        }
      });

      // POST /api/movies/add → crea una entrada de película en el manifiesto,
      // baja el póster de TMDB y lo normaliza a 750x938 (contain, blanco) con
      // sharp. Body: { id | title, title?, year?, overview?, franchise? }.
      server.middlewares.use('/api/movies/add', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false}'); return; }
        const body = await readJson(req);
        const key = readEnv('TMDB_API_KEY');
        if (!key) { res.end(JSON.stringify({ ok: false, error: 'TMDB_API_KEY missing in .env' })); return; }
        try {
          // Acepta el id de TMDB ya elegido en el autocompletado, o resuelve
          // por título si solo llegó el texto.
          let tmdbId = body.id != null ? String(body.id) : '';
          let title = String(body.title || '').trim();
          if (!tmdbId) {
            if (!title) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: 'id o title requerido' })); return; }
            const searchUrl = `https://api.themoviedb.org/3/search/movie?query=${encodeURIComponent(title)}&language=en-US&api_key=${encodeURIComponent(key)}`;
            const sr = await fetch(searchUrl);
            const sp = await sr.json();
            const first = Array.isArray(sp?.results) ? sp.results[0] : null;
            if (!first) { res.statusCode = 404; res.end(JSON.stringify({ ok: false, error: 'sin resultados en TMDB' })); return; }
            tmdbId = String(first.id);
            if (!title) title = first.title || first.original_title || '';
          }
          if (!title) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: 'title requerido' })); return; }

          // Detalle del film (títulos/póster en INGLÉS).
          const detail = async (/** @type {string} */ language) => {
            const u = `https://api.themoviedb.org/3/movie/${encodeURIComponent(tmdbId)}?language=${language}&api_key=${encodeURIComponent(key)}`;
            const r = await fetch(u);
            return r.json();
          };
          let movie = await detail('en-US');
          const posterPath = movie?.poster_path;
          if (!posterPath) { res.statusCode = 404; res.end(JSON.stringify({ ok: false, error: 'TMDB sin póster para ese film' })); return; }
          const posterUrl = `https://image.tmdb.org/t/p/original${posterPath}`;
          const releaseYear = (movie?.release_date || body.year || '').toString().slice(0, 4);

          // ── manifiesto ──
          const { path: mPath, data } = readManifest(ROOT);
          const baseId = slugify(title) || 'movie';
          let id = baseId;
          let n = 2;
          const taken = new Set((data.games || []).map((/** @type {any} */ g) => g.id));
          while (taken.has(id)) id = `${baseId}-${n++}`;

          // ── póster → 750x938 contain blanco (misma geometría que el resto) ──
          const { default: sharp } = await import('sharp');
          const imgRes = await fetch(posterUrl);
          if (!imgRes.ok) throw new Error(`download ${imgRes.status}`);
          const buf = Buffer.from(await imgRes.arrayBuffer());
          const outDir = path.join(ROOT, 'public', 'covers', id);
          fs.mkdirSync(outDir, { recursive: true });
          await sharp(buf)
            .resize(750, 938, { fit: 'contain', background: { r: 255, g: 255, b: 255 } })
            .jpeg({ quality: 92 })
            .toFile(path.join(outDir, 'front.jpg'));

          data.games.push({
            id,
            title,
            franchise: String(body.franchise || title.split(':')[0]).trim() || title,
            kind: 'movie',
            platform: 'MOVIE',
            year: Number(releaseYear) || new Date().getFullYear(),
            region: 'us',
            category: 'movie',
            backExpected: 'no',
            search: [title],
            pick: true,
            status: 'ok',
            cover: {
              front: `covers/${id}/front.jpg`,
              source: 'tmdb',
              sourceUrl: posterUrl,
              externalId: tmdbId,
              matchedTitle: movie?.title || title,
              fetchedAt: new Date().toISOString().slice(0, 19),
            },
          });
          writeManifestAtomic(mPath, data);
          res.end(JSON.stringify({ ok: true, id, front: `/covers/${id}/front.jpg?t=${Date.now()}` }));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
        }
      });

      // POST /api/movies/bulk → agrega VARIAS películas desde texto plano,
      // una por línea: "Título | Año" (año opcional). Resuelve cada una en TMDB,
      // baja su póster y normaliza 750x938 (contain blanco). Reporta creadas y
      // las que no se encontraron. Reutiliza la misma lógica que /api/movies/add.
      server.middlewares.use('/api/movies/bulk', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false}'); return; }
        const key = readEnv('TMDB_API_KEY');
        if (!key) { res.end(JSON.stringify({ ok: false, error: 'TMDB_API_KEY missing in .env' })); return; }
        const raw = (await readRaw(req)).toString('utf8');
        const lines = raw.split(/\r?\n/).map((/** @type {string} */ l) => l.trim()).filter(Boolean);
        if (!lines.length) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: 'lista vacía' })); return; }
        try {
          const { path: mPath, data } = readManifest(ROOT);
          const taken = new Set((data.games || []).map((/** @type {any} */ g) => g.id));
          const { default: sharp } = await import('sharp');
          const created = [];
          const skipped = [];

          for (const line of lines) {
            const parts = line.split('|').map((/** @type {string} */ s) => s.trim());
            const title = parts[0];
            const year = parts[1] ? Number(parts[1]) : 0;
            if (!title) { skipped.push(line); continue; }
            try {
              // 1) Buscar el film en TMDB (inglés).
              const searchUrl = `https://api.themoviedb.org/3/search/movie?query=${encodeURIComponent(title)}${year ? `&year=${year}` : ''}&language=en-US&api_key=${encodeURIComponent(key)}`;
              const sr = await fetch(searchUrl);
              const sp = await sr.json();
              const hit = Array.isArray(sp?.results) ? sp.results[0] : null;
              if (!hit?.poster_path) { skipped.push(line); continue; }
              const tmdbId = String(hit.id);
              const posterUrl = `https://image.tmdb.org/t/p/original${hit.poster_path}`;
              const releaseYear = (hit.release_date || '').toString().slice(0, 4);

              // 2) id único en el manifiesto.
              const baseId = slugify(title) || 'movie';
              let id = baseId, n = 2;
              while (taken.has(id)) id = `${baseId}-${n++}`;
              taken.add(id);

              // 3) bajar y normalizar el póster.
              const imgRes = await fetch(posterUrl);
              if (!imgRes.ok) { skipped.push(line); continue; }
              const buf = Buffer.from(await imgRes.arrayBuffer());
              const outDir = path.join(ROOT, 'public', 'covers', id);
              fs.mkdirSync(outDir, { recursive: true });
              await sharp(buf)
                .resize(750, 938, { fit: 'contain', background: { r: 255, g: 255, b: 255 } })
                .jpeg({ quality: 92 })
                .toFile(path.join(outDir, 'front.jpg'));

              data.games.push({
                id,
                title,
                franchise: title.split(':')[0].trim() || title,
                kind: 'movie',
                platform: 'MOVIE',
                year: Number(releaseYear) || new Date().getFullYear(),
                region: 'us',
                category: 'movie',
                backExpected: 'no',
                search: [title],
                pick: true,
                status: 'ok',
                cover: {
                  front: `covers/${id}/front.jpg`,
                  source: 'tmdb',
                  sourceUrl: posterUrl,
                  externalId: tmdbId,
                  matchedTitle: hit.title || title,
                  fetchedAt: new Date().toISOString().slice(0, 19),
                },
              });
              created.push(id);
            } catch {
              skipped.push(line);
            }
          }

          if (created.length) writeManifestAtomic(mPath, data);
          res.end(JSON.stringify({ ok: true, created: created.length, ids: created, skipped }));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
        }
      });

      // Bulk add. Body is plain text, one game per line:
      //   Titulo | PLATAFORMA | AÃ±o
      // (AÃ±o and platform are optional-ish; title is required.) Creates pending
      // entries, then scrapes all new ids in one pipeline run.
      server.middlewares.use('/api/games/bulk', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false}'); return; }
        const raw = (await readRaw(req)).toString('utf8');
        const lines = raw.split(/\r?\n/).map((/** @type {string} */ l) => l.trim()).filter(Boolean);
        if (!lines.length) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: 'lista vacÃ­a' })); return; }
        try {
          const { path: mPath, data } = readManifest(ROOT);
          const taken = new Set((data.games || []).map((/** @type {any} */ g) => g.id));
          const created = [];
          const skipped = [];
          for (const line of lines) {
            const parts = line.split('|').map((/** @type {string} */ s) => s.trim());
            const title = parts[0];
            const platform = (parts[1] || '').toUpperCase();
            const year = Number(parts[2]) || new Date().getFullYear();
            if (!title || !platform) { skipped.push(line); continue; }
            const baseId = slugify(title) || 'game';
            let id = baseId, n = 2;
            while (taken.has(id)) id = `${baseId}-${n++}`;
            taken.add(id);
            data.games.push({
              id, title, franchise: title.split(':')[0], platform, year,
              region: 'us', category: 'western', backExpected: 'maybe',
              search: [title], pick: true, status: 'pending',
            });
            created.push(id);
          }
          writeManifestAtomic(mPath, data);

          // Background scrape — instant response, art lands on next reload.
          if (created.length) {
            runScraper(ROOT, created).catch((e) =>
              console.error('[games/bulk] scraper failed:', e instanceof Error ? e.message : e));
          }
          res.end(JSON.stringify({ ok: true, created: created.length, ids: created, skipped }));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
        }
      });

      // List games in the SAME shape the React island consumes, so the client
      // can refetch after add/edit without a full page reload.
      server.middlewares.use('/api/games/list', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        try {
          const { data } = readManifest(ROOT);
          const games = (data.games || [])
            .filter((/** @type {any} */ g) => g.pick !== false)
            .map((/** @type {any} */ g) => {
              const c = g.cover || {};
              return {
                id: g.id, kind: g.kind || 'game', title: g.title, franchise: g.franchise, platform: g.platform,
                year: g.year, category: g.category, region: g.region,
                backExpected: g.backExpected, status: g.status,
                hasFront: Boolean(c.front), hasBack: Boolean(c.back),
                front: c.front, back: c.back, spine: c.spine, source: c.source,
              };
            });
          res.end(JSON.stringify({ ok: true, games }));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
        }
      });

      // Edit a game's metadata (title/franchise/platform/year/category).
      server.middlewares.use('/api/games/edit', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false}'); return; }
        const body = await readJson(req);
        const id = String(body.id || '');
        if (!id) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: 'id required' })); return; }
        try {
          const { path: mPath, data } = readManifest(ROOT);
          const game = (data.games || []).find((/** @type {any} */ g) => g.id === id);
          if (!game) throw new Error('game not found');
          for (const k of ['title', 'franchise', 'platform', 'category']) {
            if (typeof body[k] === 'string' && body[k].trim()) game[k] = body[k].trim();
          }
          if (body.year != null && !Number.isNaN(Number(body.year))) game.year = Number(body.year);
          writeManifestAtomic(mPath, data);
          res.end(JSON.stringify({ ok: true, game: { id: game.id, title: game.title, franchise: game.franchise, platform: game.platform, year: game.year, category: game.category } }));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
        }
      });
    },
  };
}

/** CRC32 table (IEEE 802.3) for the ZIP central directory. Built once. */
const CRC_TABLE = (() => {
  /** @type {number[]} */
  const table = new Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC32 of a Buffer, as an unsigned 32-bit int.
 * @param {Buffer} buf */
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Dependency-free ZIP writer (STORE, no compression). JPGs are already
 * compressed, so STORE keeps this tiny and fast. Returns a single Buffer.
 * @param {{ name: string, data: Buffer }[]} entries
 */
function buildZip(entries) {
  /** @type {Buffer[]} */
  const locals = [];
  /** @type {Buffer[]} */
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const size = data.length;
    // Local file header (30 bytes + name).
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // signature
    local.writeUInt16LE(20, 4);         // version needed
    local.writeUInt16LE(0x0800, 6);     // flags (UTF-8 names)
    local.writeUInt16LE(0, 8);          // method: STORE
    local.writeUInt16LE(0, 10);         // mod time
    local.writeUInt16LE(0, 12);         // mod date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);      // compressed size
    local.writeUInt32LE(size, 22);      // uncompressed size
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);         // extra length
    locals.push(local, nameBuf, data);
    // Central directory record (46 bytes + name).
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);       // version made by
    central.writeUInt16LE(20, 6);       // version needed
    central.writeUInt16LE(0x0800, 8);   // flags
    central.writeUInt16LE(0, 10);       // method STORE
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);       // extra
    central.writeUInt16LE(0, 32);       // comment
    central.writeUInt16LE(0, 34);       // disk number
    central.writeUInt16LE(0, 36);       // internal attrs
    central.writeUInt32LE(0, 38);       // external attrs
    central.writeUInt32LE(offset, 42);  // local header offset
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);     // EOCD signature
  end.writeUInt16LE(0, 4);              // disk
  end.writeUInt16LE(0, 6);              // central dir disk
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);             // comment length
  return Buffer.concat([...locals, centralBuf, end]);
}

/**
 * Print bridge (dev-only):
 *  - GET  /api/print  Ã¢â€ â€™ regenerates PDFs from the current selection.json and
 *                       returns { ok, front, back } with browser-openable URLs.
 *  - GET  /print/<f>  Ã¢â€ â€™ serves the generated files from web/print/.
 * Runs the same script as the CLI, so geometry stays identical.
 */
function printBridge() {
  const ROOT = process.cwd();
  const PRINT_DIR = path.join(ROOT, 'print');
  const SCRIPT = path.join(ROOT, 'scripts', 'print-sheets.mjs');

  return {
    name: 'print-bridge',
    /** @param {import('vite').ViteDevServer} server */
    configureServer(server) {
      // Static-ish serving of generated PDFs.
      server.middlewares.use('/print', (req, res) => {
        const rel = decodeURIComponent((req.url || '/').split('?')[0].replace(/^\/+/, ''));
        if (!rel || rel.includes('..')) { res.statusCode = 400; res.end(); return; }
        const file = path.join(PRINT_DIR, rel);
        if (!path.resolve(file).startsWith(path.resolve(PRINT_DIR))) { res.statusCode = 403; res.end(); return; }
        fs.readFile(file, (err, buf) => {
          if (err) { res.statusCode = 404; res.end('not found'); return; }
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Length', buf.length);
          res.end(buf);
        });
      });

      // Generate PDFs from an explicit id list (localStorage selection sent in body).
      server.middlewares.use('/api/print', (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"ok":false}'); return; }
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          let ids = [];
          let fit = 'fill';
          let size = 'new';
          try {
            const parsed = JSON.parse(body);
            ids = parsed?.ids ?? [];
            // Only allow known fits; default 'fill' (llavero nuevo).
            if (['art', 'fill', 'stretch', 'poster', 'cover', 'contain', 'window', 'smart'].includes(parsed?.fit)) fit = parsed.fit;
            if (['new', 'old', 'std', 'auto'].includes(parsed?.size)) size = parsed.size;
          } catch { /* empty */ }
          if (!Array.isArray(ids) || !ids.length) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: 'ids required' }));
            return;
          }
          const clean = ids.filter((i) => typeof i === 'string');
          const args = [SCRIPT, '--only', clean.join(','), '--fit', fit, '--size', size, '--side', 'both', '--pair'];
          execFile(process.execPath, args, { cwd: ROOT, windowsHide: true }, (err) => {
            if (err) {
              res.statusCode = 500;
              res.end(JSON.stringify({ ok: false, error: String(err.message || err) }));
              return;
            }
            const lastFile = path.join(PRINT_DIR, 'last.json');
            fs.readFile(lastFile, 'utf8', (e2, txt) => {
              if (e2) { res.statusCode = 500; res.end(JSON.stringify({ ok: false, error: 'no result' })); return; }
              res.end(txt);
            });
          });
        });
      });

      // Download the RAW cover JPGs for the given ids as a single ZIP.
      //   GET /api/export/download?ids=a,b,c&side=front|back|both
      // Reads web/public/covers/<id>/{front,back}.jpg, bundles with the
      // dependency-free STORE-only writer above, streams application/zip.
      // Missing files are skipped (never fail the whole batch). Guards against
      // path traversal (ids restricted to [a-z0-9-], resolved under covers/).
      server.middlewares.use('/api/export/download', (req, res) => {
        if (req.method !== 'GET') { res.statusCode = 405; res.end('method not allowed'); return; }
        const u = new URL(req.url || '/', 'http://localhost');
        const rawIds = (u.searchParams.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean);
        const sideParam = u.searchParams.get('side');
        const side = sideParam === 'front' || sideParam === 'back' ? sideParam : 'both';
        const COVERS = path.join(ROOT, 'public', 'covers');
        const MAX_IDS = 200;
        const ids = rawIds.filter((i) => /^[a-z0-9-]+$/i.test(i)).slice(0, MAX_IDS);
        if (!ids.length) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: 'ids required' })); return; }
        const sides = side === 'both' ? ['front', 'back'] : [side];
        /** @type {{ name: string, data: Buffer }[]} */
        const entries = [];
        for (const id of ids) {
          for (const s of sides) {
            const abs = path.join(COVERS, id, `${s}.jpg`);
            if (!path.resolve(abs).startsWith(path.resolve(COVERS))) continue;
            try { entries.push({ name: `${id}-${s}.jpg`, data: fs.readFileSync(abs) }); }
            catch { /* missing side: skip */ }
          }
        }
        if (!entries.length) { res.statusCode = 404; res.end(JSON.stringify({ ok: false, error: 'no images for those ids' })); return; }
        try {
          const zip = buildZip(entries);
          res.setHeader('Content-Type', 'application/zip');
          res.setHeader('Content-Disposition', `attachment; filename="covers-${Date.now()}.zip"`);
          res.setHeader('Content-Length', zip.length);
          res.end(zip);
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
        }
      });
    },
  };
}

// Astro + React. Las vistas interactivas (galerÃƒÂ­a / caja 3D / llavero) se montan
// como UNA isla React con client:only="react" porque usan window, RAF y WebGL.
// Tailwind v4 (vÃƒÂ­a plugin de Vite) habilita los componentes 8bitcn (shadcn).
export default defineConfig({
  integrations: [react()],
  vite: {
    plugins: [tailwindcss(), printBridge(), coverFixer()],
    server: {
      watch: {
        // Don't full-reload when the fake db or generated PDFs change.
        ignored: [
          '**/src/data/selection.json',
          // games.json is patched at runtime by the Cover Fixer / upload / add â€”
          // don't full-reload the island (that would drop the open fixer panel).
          '**/src/data/games.json',
          '**/src/data/games.json.tmp',
          '**/.data/**',
          '**/print/**',
        ],
      },
    },
  },
});
