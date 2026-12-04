import { useEffect, useMemo, useState } from 'react';
import type { GameView } from './types';

interface Props {
  game: GameView;
  onClose: () => void;
  // Called with the new front URL after a successful apply (cache-busted).
  onApplied: (frontUrl: string) => void;
  /** Called with the new back URL after uploading a back image. */
  onBackApplied?: (backUrl: string) => void;
  /** Called once after a multicarga batch finishes, so the studio can refresh. */
  onBulkApplied?: (summary: { ok: number; err: number }) => void;
}

interface SgdbGame {
  id: number;
  name: string;
  release_date?: number;
}
interface SgdbGrid {
  id: number;
  url: string;
  thumb: string;
  width: number;
  height: number;
  score?: number;
}

type Phase = 'search' | 'grids';

type BulkStatus = 'idle' | 'pending' | 'ok' | 'err';
interface BulkRow {
  key: string;
  file: File;
  preview: string;
  gameId: string;
  side: 'front' | 'back';
  status: BulkStatus;
  error?: string;
  warning?: string;
}

const year = (g: SgdbGame) =>
  g.release_date ? new Date(g.release_date * 1000).getFullYear() : '';

/**
 * Cover Fixer — dynamic search against SteamGridDB, pick a vertical grid, and
 * persist it as the game's front cover at 750x938 (contain, white).
 * Talks to the /api/cover/* Vite middleware in astro.config.mjs.
 */
export default function CoverFixer({ game, onClose, onApplied, onBackApplied, onBulkApplied }: Props) {
  const [phase, setPhase] = useState<Phase>('search');
  const [query, setQuery] = useState(game.title);
  const [searchGames, setSearchGames] = useState<SgdbGame[]>([]);
  const [activeGame, setActiveGame] = useState<SgdbGame | null>(null);
  const [grids, setGrids] = useState<SgdbGrid[]>([]);
  const [selectedGrid, setSelectedGrid] = useState<SgdbGrid | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState<'front' | 'back' | null>(null);
  // How each grid is previewed inside the real 28:47 window: art (contain,
  // no crop) or fill (cover, crops sides). Mirrors the print modes.
  const [gridFit, setGridFit] = useState<'art' | 'fill'>('fill');

  // Multicarga: assign N local files to N games in one batch.
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [manifest, setManifest] = useState<{ id: string; title: string; platform: string }[]>([]);
  const [bulkRows, setBulkRows] = useState<BulkRow[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  const isMovie = game.kind === 'movie';

  const runSearch = async (term: string) => {
    const q = term.trim();
    if (!q) return;
    setLoading(true); setError(null); setPhase('search');
    setActiveGame(null); setGrids([]); setSelectedGrid(null);
    try {
      if (isMovie) {
        // Películas: buscar en TMDB (títulos en inglés).
        const r = await fetch('/api/movies/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: q }),
        });
        const d = await r.json();
        if (!d.ok) throw new Error(d.error || 'search failed');
        const hits = Array.isArray(d.results) ? d.results : [];
        // Map TMDB results to the shared SgdbGame shape for the results list.
        setSearchGames(hits.map((m: any) => ({
          id: m.id,
          name: m.title,
          release_date: m.year ? Date.parse(`${m.year}-01-01`) / 1000 : undefined,
          _poster: m.posterUrl,
        })) as any);
      } else {
        const r = await fetch('/api/cover/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gameId: q }),
        });
        const d = await r.json();
        if (!d.ok) throw new Error(d.error || 'search failed');
        setSearchGames(Array.isArray(d.games) ? d.games : []);
      }
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setLoading(false);
    }
  };

  const loadGrids = async (g: SgdbGame) => {
    setActiveGame(g); setSelectedGrid(null); setGrids([]); setError(null);
    // Películas: el único "grid" es el póster del resultado TMDB → saltar a grids.
    if (isMovie) {
      const poster = (g as any)._poster as string | undefined;
      setPhase('grids');
      if (poster) {
        const grid: SgdbGrid = {
          id: g.id, url: poster, thumb: poster, width: 1000, height: 1500,
        };
        setGrids([grid]);
        setSelectedGrid(grid);
      } else {
        setError('Esta película no tiene póster en TMDB.');
      }
      return;
    }
    setLoading(true); setPhase('grids');
    try {
      const r = await fetch('/api/cover/grids', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sgdbId: g.id }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || 'grids failed');
      setGrids(Array.isArray(d.grids) ? d.grids : []);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setLoading(false);
    }
  };

  const apply = async () => {
    if (!selectedGrid || !activeGame) return;
    setApplying(true); setError(null);
    try {
      const r = await fetch('/api/cover/pick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gameId: game.id,
          url: selectedGrid.url,
          sgdbId: activeGame.id,
          matchedTitle: activeGame.name,
        }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || 'apply failed');
      onApplied(d.front);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setApplying(false);
    }
  };

  // Auto-search on open with the game title.
  useEffect(() => { runSearch(game.title); /* eslint-disable-next-line */ }, [game.id]);

  // Upload a local file as the front (default) or the back of this game.
  const upload = async (file: File, side: 'front' | 'back') => {
    setUploading(side); setError(null); setNotice(null);
    try {
      const r = await fetch(
        `/api/cover/upload?gameId=${encodeURIComponent(game.id)}&side=${side}`,
        { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file },
      );
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || 'upload failed');
      if (d.warning) setNotice(d.warning);
      if (side === 'back') onBackApplied?.(d.url);
      else onApplied(d.url);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setUploading(null);
    }
  };

  // Load the manifest game list (for the multicarga per-file game selector).
  useEffect(() => {
    if (mode !== 'bulk' || manifest.length) return;
    fetch('/api/games/list', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok && Array.isArray(d.games)) {
          setManifest(d.games.map((g: any) => ({ id: g.id, title: g.title, platform: g.platform })));
        }
      })
      .catch(() => { /* ignore */ });
  }, [mode, manifest.length]);

  // Add picked files as rows (pre-selecting this game for the first row).
  const addFiles = (files: FileList | null) => {
    if (!files || !files.length) return;
    setBulkRows((prev) => {
      const next: BulkRow[] = Array.from(files).map((file, i) => ({
        key: `${file.name}-${file.size}-${Date.now()}-${i}`,
        file,
        preview: URL.createObjectURL(file),
        gameId: prev.length === 0 && i === 0 ? game.id : (manifest[0]?.id || ''),
        side: 'front',
        status: 'idle',
      }));
      return [...prev, ...next];
    });
  };

  const updateRow = (key: string, patch: Partial<BulkRow>) =>
    setBulkRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const removeRow = (key: string) =>
    setBulkRows((prev) => {
      const row = prev.find((r) => r.key === key);
      if (row) URL.revokeObjectURL(row.preview);
      return prev.filter((r) => r.key !== key);
    });

  const fileToBase64 = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^,]*;base64,/, ''));
      reader.onerror = () => reject(reader.error || new Error('lectura fallida'));
      reader.readAsDataURL(file);
    });

  const uploadAll = async () => {
    const ready = bulkRows.filter((r) => r.gameId && r.status !== 'ok');
    if (!ready.length || bulkBusy) return;
    setBulkBusy(true);
    setError(null);
      setBulkRows((prev) => prev.map((r) =>
        (r.gameId && r.status !== 'ok') ? { ...r, status: 'pending', error: undefined, warning: undefined } : r));
    try {
      const items = await Promise.all(ready.map(async (r) => ({
        gameId: r.gameId,
        side: r.side,
        dataBase64: await fileToBase64(r.file),
      })));
      const res = await fetch('/api/cover/bulk-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const d = await res.json();
      if (!d.ok) throw new Error(d.error || 'multicarga falló');
      const results: any[] = Array.isArray(d.results) ? d.results : [];
      let ok = 0, err = 0;
      setBulkRows((prev) => prev.map((r) => {
        const i = ready.findIndex((x) => x.key === r.key);
        if (i === -1) return r;
        const rr = results[i];
        if (rr?.ok) { ok++; return { ...r, status: 'ok', error: undefined, warning: rr?.warning || undefined }; }
        err++; return { ...r, status: 'err', error: rr?.error || 'error' };
      }));
      onBulkApplied?.({ ok, err });
    } catch (e: any) {
      setError(String(e?.message || e));
      setBulkRows((prev) => prev.map((r) =>
        r.status === 'pending' ? { ...r, status: 'err', error: String(e?.message || e) } : r));
    } finally {
      setBulkBusy(false);
    }
  };

  const resultsLabel = useMemo(
    () => (phase === 'search' ? `${searchGames.length} RESULTADOS` : `${grids.length} GRIDS`),
    [phase, searchGames.length, grids.length],
  );

  return (
    <div className="cf-root" role="dialog" aria-label="Cambiar arte de portada">
      <div className="cf-panel">
        <header className="cf-head">
          <div className="cf-title">
            <span className="cf-eyebrow">CAMBIAR ARTE</span>
            <span className="cf-game">{game.title} · {game.platform}</span>
          </div>
          <div className="cf-head-right">
            <div className="cf-mode" role="group" aria-label="Modo de carga">
              <button
                type="button"
                className={`cf-mode-btn${mode === 'single' ? ' is-on' : ''}`}
                onClick={() => setMode('single')}
              >
                UNA
              </button>
              <button
                type="button"
                className={`cf-mode-btn${mode === 'bulk' ? ' is-on' : ''}`}
                onClick={() => setMode('bulk')}
              >
                MULTICARGA
              </button>
            </div>
            <button type="button" className="cf-x" onClick={onClose} aria-label="Cerrar">✕</button>
          </div>
        </header>

        {mode === 'single' && (
        <>
        <div className="cf-searchbar">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') runSearch(query); }}
            placeholder="BUSCAR JUEGO EN STEAMGRIDDB…"
            aria-label="Buscar en SteamGridDB"
          />
          <button type="button" className="cf-go" onClick={() => runSearch(query)} disabled={loading}>
            BUSCAR
          </button>
          {phase === 'grids' && (
            <button type="button" className="cf-back" onClick={() => setPhase('search')}>
              ‹ JUEGOS
            </button>
          )}
        </div>

        <div className="cf-status">
          <span className="data">{loading ? 'BUSCANDO…' : resultsLabel}</span>
          {activeGame && phase === 'grids' && (
            <span className="cf-active">{activeGame.name}</span>
          )}
          {phase === 'grids' && !loading && grids.length > 0 && (
            <div className="cf-fit-toggle" role="group" aria-label="Vista previa en la ventana">
              <button
                type="button"
                className={`cf-fit-btn${gridFit === 'art' ? ' is-on' : ''}`}
                onClick={() => setGridFit('art')}
                title="Arte completo sobre blanco (sin recorte)"
              >
                ARTE
              </button>
              <button
                type="button"
                className={`cf-fit-btn${gridFit === 'fill' ? ' is-on' : ''}`}
                onClick={() => setGridFit('fill')}
                title="Llena la ventana recortando los costados"
              >
                LLENO
              </button>
            </div>
          )}
        </div>

        {error && <div className="cf-error">✕ {error}</div>}
        {notice && !error && <div className="cf-notice">⚠ {notice}</div>}

        {/* Loading skeletons — flat pulse, no shimmer gradient (Nothing style). */}
        {loading && phase === 'search' && (
          <div className="cf-games" aria-busy="true">
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="cf-skel-row" style={{ animationDelay: `${i * 60}ms` }} />
            ))}
          </div>
        )}
        {loading && phase === 'grids' && (
          <div className="cf-grids" aria-busy="true">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="cf-skel-grid" style={{ animationDelay: `${i * 50}ms` }} />
            ))}
          </div>
        )}

        {/* Phase: pick the SGDB game */}
        {phase === 'search' && !loading && (
          <div className="cf-games">
            {searchGames.map((g) => (
              <button
                key={g.id}
                type="button"
                className="cf-game-row"
                onClick={() => loadGrids(g)}
              >
                <span className="cf-game-name">{g.name}</span>
                <span className="cf-game-year data">{year(g)}</span>
              </button>
            ))}
            {!searchGames.length && !error && (
              <p className="cf-empty">Sin resultados. Probá con otro título.</p>
            )}
          </div>
        )}

        {/* Phase: pick a grid */}
        {phase === 'grids' && !loading && (
          <>
            <div className="cf-grids">
              {grids.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className={`cf-grid${selectedGrid?.id === g.id ? ' is-sel' : ''}`}
                  onClick={() => setSelectedGrid(g)}
                  title={`${g.width}×${g.height} — vista en ventana 28×47 (${gridFit})`}
                >
                  <img
                    src={g.thumb}
                    alt=""
                    loading="lazy"
                    style={{ objectFit: gridFit === 'fill' ? 'cover' : 'contain' }}
                  />
                  <span className="cf-grid-dim data">{g.width}×{g.height}</span>
                </button>
              ))}
              {!grids.length && !error && (
                <p className="cf-empty">Este juego no tiene grids verticales.</p>
              )}
            </div>
            {selectedGrid && (
              <div className="cf-applybar">
                <div className="cf-preview" aria-label="Vista previa en ventana 28×47">
                  <img
                    src={selectedGrid.url}
                    alt="Vista previa"
                    style={{ objectFit: gridFit === 'fill' ? 'cover' : 'contain' }}
                  />
                </div>
                <div className="cf-apply-meta">
                  <span className="data">{selectedGrid.width}×{selectedGrid.height} · ventana 28×47 ({gridFit === 'fill' ? 'LLENO' : 'ARTE'})</span>
                  <button
                    type="button"
                    className="cf-apply"
                    onClick={apply}
                    disabled={applying}
                  >
                    {applying ? 'APLICANDO…' : 'USAR ESTA PORTADA'}
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* Upload your own image — front or back. Always available. */}
        <div className="cf-upload">
          <span className="cf-up-label">SUBIR MI IMAGEN</span>
          <label className={`cf-up-btn${uploading === 'front' ? ' is-busy' : ''}`}>
            {uploading === 'front' ? 'SUBIENDO…' : 'FRENTE'}
            <input
              type="file"
              accept="image/*"
              hidden
              disabled={uploading !== null}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload(f, 'front');
                e.currentTarget.value = '';
              }}
            />
          </label>
          <label className={`cf-up-btn${uploading === 'back' ? ' is-busy' : ''}`}>
            {uploading === 'back' ? 'SUBIENDO…' : 'REVERSO'}
            <input
              type="file"
              accept="image/*"
              hidden
              disabled={uploading !== null}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload(f, 'back');
                e.currentTarget.value = '';
              }}
            />
          </label>
          <span className="cf-up-hint">JPG / PNG — se ajusta a 750×938 sin recortar</span>
        </div>
        </>
        )}

        {mode === 'bulk' && (
          <div className="cf-bulk">
            <div className="cf-bulk-head">
              <label className={`cf-up-btn${bulkBusy ? ' is-busy' : ''}`}>
                + AGREGAR IMÁGENES
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  disabled={bulkBusy}
                  onChange={(e) => { addFiles(e.target.files); e.currentTarget.value = ''; }}
                />
              </label>
              <span className="cf-up-hint">
                {bulkRows.length ? `${bulkRows.length} ARCHIVO(S)` : 'ELEGÍ N IMÁGENES Y ASIGNÁ CADA UNA A UN JUEGO'}
              </span>
              <button
                type="button"
                className="cf-apply cf-bulk-go"
                onClick={uploadAll}
                disabled={bulkBusy || !bulkRows.some((r) => r.gameId && r.status !== 'ok')}
              >
                {bulkBusy ? 'SUBIENDO…' : 'SUBIR TODOS'}
              </button>
            </div>

            {bulkRows.length === 0 ? (
              <p className="cf-empty">Todavía no agregaste imágenes.</p>
            ) : (
              <div className="cf-bulk-list">
                {bulkRows.map((r) => (
                  <div className={`cf-bulk-row is-${r.status}`} key={r.key}>
                    <div className="cf-bulk-thumb">
                      <img src={r.preview} alt="" />
                    </div>
                    <div className="cf-bulk-main">
                      <span className="cf-bulk-name" title={r.file.name}>{r.file.name}</span>
                      <div className="cf-bulk-controls">
                        <select
                          className="cf-bulk-select"
                          value={r.gameId}
                          disabled={bulkBusy || r.status === 'ok'}
                          onChange={(e) => updateRow(r.key, { gameId: e.target.value })}
                          aria-label="Asignar a juego"
                        >
                          <option value="">— ELEGIR JUEGO —</option>
                          {manifest.map((g) => (
                            <option key={g.id} value={g.id}>{g.title} · {g.platform}</option>
                          ))}
                        </select>
                        <div className="cf-side">
                          <button
                            type="button"
                            className={`cf-side-btn${r.side === 'front' ? ' is-on' : ''}`}
                            disabled={bulkBusy || r.status === 'ok'}
                            onClick={() => updateRow(r.key, { side: 'front' })}
                          >
                            FRENTE
                          </button>
                          <button
                            type="button"
                            className={`cf-side-btn${r.side === 'back' ? ' is-on' : ''}`}
                            disabled={bulkBusy || r.status === 'ok'}
                            onClick={() => updateRow(r.key, { side: 'back' })}
                          >
                            REVERSO
                          </button>
                        </div>
                      </div>
                      {(r.status === 'err' && r.error) && (
                        <span className="cf-bulk-err">✕ {r.error}</span>
                      )}
                      {(r.status === 'ok' && r.warning) && (
                        <span className="cf-bulk-warn">⚠ {r.warning}</span>
                      )}
                    </div>
                    <span className="cf-bulk-state data">
                      {r.status === 'ok' ? 'OK' :
                       r.status === 'err' ? 'ERR' :
                       r.status === 'pending' ? '…' : ''}
                    </span>
                    {r.status !== 'ok' && (
                      <button
                        type="button"
                        className="cf-bulk-del"
                        onClick={() => removeRow(r.key)}
                        disabled={bulkBusy}
                        aria-label="Quitar"
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <style>{`
        .cf-root {
          position: fixed; inset: 0; z-index: 500;
          display: flex; align-items: center; justify-content: center;
          background: rgba(0,0,0,0.72);
          font-family: var(--font-ui, 'Geist Pixel', ui-monospace, monospace);
        }
        .cf-panel {
          width: min(920px, 92vw); max-height: 88vh; display: flex; flex-direction: column;
          background: var(--background); color: var(--foreground);
          border: 1px solid var(--border);
        }
        .cf-head {
          display: flex; align-items: center; justify-content: space-between;
          padding: 14px 16px; border-bottom: 1px solid var(--border);
        }
        .cf-title { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
        .cf-eyebrow { font-size: 10px; letter-spacing: .18em; color: rgba(255,255,255,0.5); }
        .cf-game { font-size: 13px; letter-spacing: .04em; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .cf-x {
          background: transparent; border: 1px solid var(--border); color: var(--foreground);
          width: 32px; height: 32px; cursor: pointer; font-size: 14px;
        }
        .cf-x:hover { background: var(--foreground); color: var(--background); }
        .cf-head-right { display: flex; align-items: center; gap: 10px; }
        .cf-mode { display: flex; border: 1px solid var(--border); }
        .cf-mode-btn {
          background: transparent; border: 0; color: rgba(255,255,255,0.55);
          font-family: inherit; font-size: 10px; letter-spacing: .1em; text-transform: uppercase;
          padding: 6px 10px; cursor: pointer;
        }
        .cf-mode-btn:first-child { border-right: 1px solid var(--border); }
        .cf-mode-btn.is-on { background: var(--foreground); color: var(--background); }
        .cf-mode-btn:active { transform: scale(0.96); }

        .cf-searchbar { display: flex; gap: 8px; padding: 12px 16px 0; }
        .cf-searchbar input {
          flex: 1; background: transparent; border: 1px solid var(--border); outline: none;
          color: var(--foreground); font-family: inherit; font-size: 12px;
          letter-spacing: .05em; text-transform: uppercase; padding: 9px 12px;
        }
        .cf-searchbar input::placeholder { color: rgba(255,255,255,0.4); }
        .cf-go, .cf-back {
          background: transparent; border: 1px solid var(--border); color: var(--foreground);
          font-family: inherit; font-size: 11px; letter-spacing: .06em; text-transform: uppercase;
          padding: 0 14px; cursor: pointer; white-space: nowrap;
        }
        .cf-go:hover:not(:disabled), .cf-back:hover { background: var(--foreground); color: var(--background); }
        .cf-go:disabled { opacity: .4; cursor: not-allowed; }

        .cf-status {
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          padding: 10px 16px; font-size: 10px; letter-spacing: .1em;
          color: rgba(255,255,255,0.55);
        }
        .cf-active { color: var(--foreground); text-transform: uppercase; letter-spacing: .04em; }
        .cf-error {
          margin: 0 16px 8px; padding: 8px 12px; font-size: 11px;
          border: 1px solid #7a2a2a; color: #ffb4b4; letter-spacing: .03em;
        }
        .cf-notice {
          margin: 0 16px 8px; padding: 8px 12px; font-size: 11px;
          border: 1px solid #7a6a2a; color: #ffe6a0; letter-spacing: .03em;
        }

        .cf-games { overflow-y: auto; padding: 0 16px 16px; display: flex; flex-direction: column; }
        .cf-game-row {
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          background: transparent; border: 0; border-bottom: 1px solid var(--border);
          color: var(--foreground); text-align: left; cursor: pointer;
          padding: 11px 4px; font-family: inherit; font-size: 12px; letter-spacing: .02em;
        }
        .cf-game-row:hover { background: rgba(255,255,255,0.06); }
        .cf-game-name { text-transform: uppercase; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .cf-game-year { color: rgba(255,255,255,0.5); font-size: 11px; }

        .cf-grids {
          overflow-y: auto; padding: 4px 16px 16px;
          display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 10px;
        }
        .cf-grid {
          position: relative; padding: 0; border: 1px solid var(--border);
          background: #fff; cursor: pointer; overflow: hidden;
          aspect-ratio: 28 / 47; /* ventana física real del acrílico */
        }
        .cf-grid img { width: 100%; height: 100%; display: block; }
        .cf-grid.is-sel { outline: 2px solid var(--foreground); outline-offset: -2px; border-color: var(--foreground); }
        .cf-grid-dim {
          position: absolute; left: 0; bottom: 0; right: 0;
          background: rgba(0,0,0,0.7); color: #fff; font-size: 9px;
          padding: 2px 4px; text-align: center; letter-spacing: .05em;
        }

        /* ARTE / LLENO preview toggle */
        .cf-fit-toggle { display: flex; border: 1px solid var(--border); }
        .cf-fit-btn {
          background: transparent; border: 0; color: rgba(255,255,255,0.55);
          font-family: inherit; font-size: 10px; letter-spacing: .08em; text-transform: uppercase;
          padding: 5px 10px; cursor: pointer;
        }
        .cf-fit-btn:first-child { border-right: 1px solid var(--border); }
        .cf-fit-btn.is-on { background: var(--foreground); color: var(--background); }
        .cf-fit-btn:active { transform: scale(0.96); }

        .cf-applybar {
          display: flex; gap: 14px; align-items: center;
          padding: 12px 16px; border-top: 1px solid var(--border); background: var(--background);
        }
        .cf-preview {
          width: 64px; aspect-ratio: 28 / 47; background: #fff;
          border: 1px solid var(--border); flex: 0 0 auto; overflow: hidden;
        }
        .cf-preview img { width: 100%; height: 100%; display: block; }
        .cf-apply-meta { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; flex: 1; }
        .cf-apply-meta .data { font-size: 11px; color: rgba(255,255,255,0.55); }
        .cf-apply {
          background: transparent; border: 1px solid var(--border); color: var(--foreground);
          font-family: inherit; font-size: 12px; letter-spacing: .06em; text-transform: uppercase;
          padding: 10px 18px; cursor: pointer;
        }
        .cf-apply:hover:not(:disabled) { background: var(--foreground); color: var(--background); }
        .cf-apply:disabled { opacity: .4; cursor: not-allowed; }

        .cf-empty { grid-column: 1 / -1; color: rgba(255,255,255,0.5); font-size: 12px; padding: 16px 4px; }

        .cf-upload {
          display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
          padding: 12px 16px; border-top: 1px solid var(--border);
          background: var(--background); margin-top: auto;
        }
        .cf-up-label {
          font-size: 10px; letter-spacing: .14em; color: rgba(255,255,255,0.55);
          margin-right: 4px;
        }
        .cf-up-btn {
          background: transparent; border: 1px solid var(--border); color: var(--foreground);
          font-family: inherit; font-size: 11px; letter-spacing: .06em; text-transform: uppercase;
          padding: 9px 14px; cursor: pointer; white-space: nowrap;
        }
        .cf-up-btn:hover { background: var(--foreground); color: var(--background); }
        .cf-up-btn:active { transform: scale(0.96); }
        .cf-up-btn.is-busy { opacity: .5; cursor: wait; }
        .cf-up-hint { font-size: 10px; color: rgba(255,255,255,0.4); letter-spacing: .02em; }

        /* Multicarga */
        .cf-bulk { display: flex; flex-direction: column; overflow: hidden; padding: 12px 16px; gap: 12px; }
        .cf-bulk-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .cf-bulk-go { margin-left: auto; }
        .cf-bulk-list { display: flex; flex-direction: column; overflow-y: auto; border-top: 1px solid var(--border); }
        .cf-bulk-row {
          display: flex; align-items: center; gap: 12px;
          padding: 10px 4px; border-bottom: 1px solid var(--border);
        }
        .cf-bulk-row.is-ok { opacity: .75; }
        .cf-bulk-thumb {
          width: 40px; aspect-ratio: 28 / 47; background: #fff;
          border: 1px solid var(--border); flex: 0 0 auto; overflow: hidden;
        }
        .cf-bulk-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
        .cf-bulk-main { display: flex; flex-direction: column; gap: 6px; min-width: 0; flex: 1; }
        .cf-bulk-name {
          font-size: 11px; letter-spacing: .02em; color: var(--foreground);
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        .cf-bulk-controls { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
        .cf-bulk-select {
          background: transparent; border: 1px solid var(--border); color: var(--foreground);
          font-family: inherit; font-size: 11px; letter-spacing: .02em;
          padding: 6px 8px; max-width: 280px; cursor: pointer;
        }
        .cf-bulk-select:disabled { opacity: .5; cursor: not-allowed; }
        .cf-bulk-select option { background: var(--background); color: var(--foreground); }
        .cf-side { display: flex; border: 1px solid var(--border); }
        .cf-side-btn {
          background: transparent; border: 0; color: rgba(255,255,255,0.55);
          font-family: inherit; font-size: 10px; letter-spacing: .08em; text-transform: uppercase;
          padding: 6px 9px; cursor: pointer;
        }
        .cf-side-btn:first-child { border-right: 1px solid var(--border); }
        .cf-side-btn.is-on { background: var(--foreground); color: var(--background); }
        .cf-side-btn:disabled { opacity: .4; cursor: not-allowed; }
        .cf-side-btn:active:not(:disabled) { transform: scale(0.96); }
        .cf-bulk-err { font-size: 10px; color: #ffb4b4; letter-spacing: .02em; }
        .cf-bulk-warn { font-size: 10px; color: #ffe6a0; letter-spacing: .02em; }
        .cf-bulk-state { font-size: 10px; letter-spacing: .08em; min-width: 28px; text-align: right; }
        .cf-bulk-row.is-ok .cf-bulk-state { color: #9fdf9f; }
        .cf-bulk-row.is-err .cf-bulk-state { color: #ffb4b4; }
        .cf-bulk-del {
          background: transparent; border: 1px solid var(--border); color: var(--foreground);
          width: 26px; height: 26px; cursor: pointer; font-size: 13px; line-height: 1;
          flex: 0 0 auto;
        }
        .cf-bulk-del:hover:not(:disabled) { background: var(--foreground); color: var(--background); }
        .cf-bulk-del:disabled { opacity: .4; cursor: not-allowed; }

        /* Press feedback on the flat controls (Emil: scale on :active) */
        .cf-go:active:not(:disabled), .cf-back:active, .cf-apply:active:not(:disabled) { transform: scale(0.97); }
        .cf-grid:active { transform: scale(0.98); }
        .cf-grid, .cf-game-row, .cf-go, .cf-back, .cf-apply { transition: transform .12s ease, background .15s ease, color .15s ease; }

        /* Skeletons: flat opacity pulse (no gradient shimmer). */
        .cf-skel-row, .cf-skel-grid { background: rgba(255,255,255,0.06); animation: cf-pulse 1.1s ease-in-out infinite; }
        .cf-skel-row { height: 40px; border-bottom: 1px solid var(--border); }
        .cf-skel-grid { aspect-ratio: 2/3; border: 1px solid var(--border); }
        @keyframes cf-pulse { 0%, 100% { opacity: .35; } 50% { opacity: .8; } }

        @media (prefers-reduced-motion: reduce) {
          .cf-skel-row, .cf-skel-grid { animation: none; opacity: .5; }
          .cf-root { animation: none; }
          .cf-grid, .cf-game-row, .cf-go, .cf-back, .cf-apply, .cf-up-btn { transition: none; }
          .cf-go:active, .cf-back:active, .cf-apply:active, .cf-grid:active, .cf-up-btn:active { transform: none; }
        }
      `}</style>
    </div>
  );
}
