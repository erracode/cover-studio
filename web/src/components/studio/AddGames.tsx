import { useState, useEffect, useRef, useCallback } from 'react';

interface Props {
  onClose: () => void;
  /** Called after games are added (so the caller can refresh/reload). */
  onAdded: (count: number) => void;
  onToast: (kind: 'ok' | 'err', msg: string) => void;
}

export const PLATFORMS = [
  'PS1', 'PS2', 'PS3', 'PS4', 'PS5', 'PSP', 'VITA',
  'XBOX', 'XBOX360', 'XBOXONE',
  'GC', 'WII', 'WIIU', 'SWITCH',
  'NES', 'SNES', 'N64', 'GBA', 'GBC', 'GB', 'NDS', 'N3DS',
  'DREAMCAST', 'SATURN', 'MEGADRIVE', 'PC',
];

type Mode = 'single' | 'bulk';
type Kind = 'game' | 'movie';

interface SgdbGame {
  id: number;
  name: string;
  release_date?: number;
}

/** TMDB search result (via /api/movies/search proxy). */
interface MovieHit {
  id: number;
  title: string;
  year?: string;
  posterUrl?: string;
  overview?: string;
}

/** Normalized autocomplete entry (games + movies share one dropdown). */
interface Suggestion {
  id: number;
  name: string;
  year?: number;
  posterUrl?: string;
  isMovie: boolean;
}

/** SteamGridDB `release_date` is unix seconds → the year, or undefined. */
function yearOf(g: SgdbGame): number | undefined {
  if (!g.release_date) return undefined;
  const y = new Date(g.release_date * 1000).getFullYear();
  return Number.isFinite(y) && y > 1900 ? y : undefined;
}

/** Add games to the manifest: one at a time, or a pasted list to be scraped. */
export default function AddGames({ onClose, onAdded, onToast }: Props) {
  const [mode, setMode] = useState<Mode>('single');
  const [kind, setKind] = useState<Kind>('game');
  const [busy, setBusy] = useState(false);

  // single
  const [title, setTitle] = useState('');
  const [platform, setPlatform] = useState('PS2');
  const [year, setYear] = useState('');
  const [franchise, setFranchise] = useState('');
  // TMDB id elegido en el autocompletado (null = agregar por título).
  const [tmdbId, setTmdbId] = useState<number | null>(null);

  // autocomplete
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [searching, setSearching] = useState(false);
  const skipNext = useRef(false);   // don't re-search right after a pick
  const boxRef = useRef<HTMLDivElement | null>(null);

  // bulk
  const [bulk, setBulk] = useState('');

  // Debounced autocomplete (300ms). Cheap on the API, responsive to typing.
  useEffect(() => {
    if (mode !== 'single') return;
    const q = title.trim();
    if (skipNext.current) { skipNext.current = false; return; }
    if (q.length < 2) { setSuggestions([]); setOpen(false); return; }

    const ctrl = new AbortController();
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        if (kind === 'movie') {
          // Películas → proxy TMDB; mapea a la forma común del dropdown.
          const r = await fetch('/api/movies/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: q }),
            signal: ctrl.signal,
          });
          const d = await r.json();
          if (!ctrl.signal.aborted) {
            const hits: MovieHit[] = d.ok && Array.isArray(d.results) ? d.results : [];
            setSuggestions(hits.slice(0, 8).map((m) => ({
              id: m.id,
              name: m.title,
              year: m.year ? Number(m.year) : undefined,
              posterUrl: m.posterUrl,
              isMovie: true,
            })));
            setOpen(true);
            setActive(-1);
          }
        } else {
          const r = await fetch('/api/cover/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ gameId: q }),
            signal: ctrl.signal,
          });
          const d = await r.json();
          if (!ctrl.signal.aborted) {
            const games: SgdbGame[] = d.ok && Array.isArray(d.games) ? d.games.slice(0, 8) : [];
            setSuggestions(games.map((g) => ({
              id: g.id,
              name: g.name,
              year: yearOf(g),
              isMovie: false,
            })));
            setOpen(true);
            setActive(-1);
          }
        }
      } catch {
        /* aborted or network error — ignore */
      } finally {
        if (!ctrl.signal.aborted) setSearching(false);
      }
    }, 300);

    return () => { clearTimeout(t); ctrl.abort(); };
  }, [title, mode, kind]);

  // Close the dropdown on an outside click.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const choose = useCallback((g: Suggestion) => {
    skipNext.current = true;
    setTitle(g.name);
    if (g.year) setYear(String(g.year));
    // Recordamos el id de TMDB solo para películas.
    setTmdbId(g.isMovie ? g.id : null);
    setSuggestions([]);
    setOpen(false);
    setActive(-1);
  }, []);

  const onTitleKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || suggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (i + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      choose(suggestions[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  };

  const addSingle = async () => {
    if (!title.trim()) { onToast('err', 'Falta el título'); return; }
    setBusy(true);
    setOpen(false);
    try {
      if (kind === 'movie') {
        const r = await fetch('/api/movies/add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: tmdbId ?? undefined,
            title: title.trim(),
            year: year ? Number(year) : undefined,
            franchise: franchise.trim() || undefined,
          }),
        });
        const d = await r.json();
        if (!d.ok) throw new Error(d.error || 'no se pudo agregar la película');
        onToast('ok', `Película agregada: ${title.trim()}`);
        onAdded(1);
        setTitle(''); setYear(''); setFranchise(''); setSuggestions([]); setTmdbId(null);
        return;
      }
      const r = await fetch('/api/games/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          platform,
          year: year ? Number(year) : undefined,
          franchise: franchise.trim() || undefined,
        }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || 'no se pudo agregar');
      onToast('ok', `Agregado y scrapeado: ${title.trim()}`);
      onAdded(1);
      setTitle(''); setYear(''); setFranchise(''); setSuggestions([]);
    } catch (e: any) {
      onToast('err', String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };

  const addBulk = async () => {
    const lines = bulk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) { onToast('err', 'La lista está vacía'); return; }
    setBusy(true);
    try {
      const r = await fetch('/api/games/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: bulk,
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || 'no se pudo procesar la lista');
      const skipped = d.skipped?.length ? ` · ${d.skipped.length} salteadas` : '';
      onToast('ok', `${d.created} agregados${skipped}`);
      onAdded(d.created);
      setBulk('');
    } catch (e: any) {
      onToast('err', String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };

  // Lista de PELÍCULAS: una por línea, "Título | Año" (año opcional).
  const addMoviesBulk = async () => {
    const lines = bulk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) { onToast('err', 'La lista está vacía'); return; }
    setBusy(true);
    try {
      const r = await fetch('/api/movies/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: bulk,
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || 'no se pudo procesar la lista');
      const skipped = d.skipped?.length ? ` · ${d.skipped.length} no encontradas` : '';
      onToast('ok', `${d.created} películas agregadas${skipped}`);
      onAdded(d.created);
      setBulk('');
    } catch (e: any) {
      onToast('err', String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ag-root" role="dialog" aria-label="Agregar juegos">
      <div className="ag-panel">
        <header className="ag-head">
          <span className="ag-eyebrow">AGREGAR JUEGOS</span>
          <button type="button" className="ag-x" onClick={onClose} aria-label="Cerrar">✕</button>
        </header>

        <div className="ag-tabs">
          <button
            type="button"
            className={`ag-tab${mode === 'single' ? ' is-on' : ''}`}
            onClick={() => setMode('single')}
          >
            UNO
          </button>
          <button
            type="button"
            className={`ag-tab${mode === 'bulk' ? ' is-on' : ''}`}
            onClick={() => setMode('bulk')}
          >
            LISTA
          </button>
        </div>

        <div className="ag-kind">
          <button
            type="button"
            className={`ag-kind-tab${kind === 'game' ? ' is-on' : ''}`}
            onClick={() => { setKind('game'); setSuggestions([]); setTmdbId(null); setOpen(false); }}
          >
            JUEGO
          </button>
          <button
            type="button"
            className={`ag-kind-tab${kind === 'movie' ? ' is-on' : ''}`}
            onClick={() => { setKind('movie'); setSuggestions([]); setOpen(false); }}
          >
            PELÍCULA
          </button>
        </div>

        {mode === 'single' ? (
          <div className="ag-body">
            <div className="ag-field ag-suggest-field" ref={boxRef}>
              <span>TÍTULO</span>
              <div className="ag-input-wrap">
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={onTitleKey}
                  onFocus={() => { if (suggestions.length) setOpen(true); }}
                  placeholder={kind === 'movie' ? 'Ej: El Padrino' : 'Ej: Silent Hill 3'}
                  autoComplete="off"
                  role="combobox"
                  aria-expanded={open}
                  aria-controls="ag-suggest-list"
                  aria-autocomplete="list"
                />
                {searching && <span className="ag-spin">·</span>}
              </div>
              {open && suggestions.length > 0 && (
                <ul className="ag-suggest" id="ag-suggest-list" role="listbox">
                  {suggestions.map((g, i) => (
                    <li key={g.id} role="option" aria-selected={i === active}>
                      <button
                        type="button"
                        className={`ag-suggest-item${i === active ? ' is-active' : ''}`}
                        onMouseEnter={() => setActive(i)}
                        onMouseDown={(e) => { e.preventDefault(); choose(g); }}
                      >
                        {g.posterUrl && (
                          <img className="ag-suggest-poster" src={g.posterUrl} alt="" loading="lazy" />
                        )}
                        <span className="ag-suggest-name">{g.name}</span>
                        {g.year && <span className="ag-suggest-year">{g.year}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="ag-row">
              {kind === 'game' ? (
                <label className="ag-field">
                  <span>PLATAFORMA</span>
                  <select value={platform} onChange={(e) => setPlatform(e.target.value)}>
                    {PLATFORMS.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </label>
              ) : (
                <label className="ag-field">
                  <span>FORMATO</span>
                  <input value="PELÍCULA" readOnly aria-readonly="true" />
                </label>
              )}
              <label className="ag-field">
                <span>AÑO</span>
                <input value={year} onChange={(e) => setYear(e.target.value)} placeholder="2003" inputMode="numeric" />
              </label>
            </div>
            <label className="ag-field">
              <span>FRANQUICIA (opcional)</span>
              <input value={franchise} onChange={(e) => setFranchise(e.target.value)} placeholder="Silent Hill" />
            </label>
            <button type="button" className="ag-submit" onClick={addSingle} disabled={busy}>
              {busy
                ? (kind === 'movie' ? 'AGREGANDO…' : 'AGREGANDO…')
                : (kind === 'movie' ? 'AGREGAR PELÍCULA' : 'AGREGAR Y BUSCAR ARTE')}
            </button>
          </div>
        ) : (
          <div className="ag-body">
            <label className="ag-field">
              <span>
                {kind === 'movie'
                  ? 'UNA PELÍCULA POR LÍNEA · Título | Año (opcional)'
                  : 'UNA LÍNEA POR JUEGO · Título | Plataforma | Año'}
              </span>
              <textarea
                value={bulk}
                onChange={(e) => setBulk(e.target.value)}
                rows={9}
                placeholder={kind === 'movie'
                  ? 'Inception | 2010\nInterstellar | 2014\nThe Matrix | 1999'
                  : 'Silent Hill 3 | PS2 | 2003\nRule of Rose | PS2 | 2006\nKuon | PS2 | 2004'}
              />
            </label>
            <button
              type="button"
              className="ag-submit"
              onClick={kind === 'movie' ? addMoviesBulk : addBulk}
              disabled={busy}
            >
              {busy
                ? 'PROCESANDO…'
                : kind === 'movie'
                  ? 'AGREGAR PELÍCULAS Y BUSCAR PÓSTER'
                  : 'AGREGAR LISTA Y BUSCAR ARTE'}
            </button>
          </div>
        )}
      </div>

      <style>{`
        .ag-root {
          position: fixed; inset: 0; z-index: 600;
          display: flex; align-items: center; justify-content: center;
          background: rgba(0,0,0,0.72);
          font-family: var(--font-ui, 'Geist Pixel', ui-monospace, monospace);
        }
        .ag-panel {
          width: min(560px, 92vw); max-height: 88vh;
          display: flex; flex-direction: column;
          background: var(--background); color: var(--foreground);
          border: 1px solid var(--border);
        }
        .ag-head {
          display: flex; align-items: center; justify-content: space-between;
          padding: 14px 16px; border-bottom: 1px solid var(--border);
        }
        .ag-eyebrow { font-size: 11px; letter-spacing: .16em; color: rgba(255,255,255,0.6); }
        .ag-x { background: transparent; border: 1px solid var(--border); color: var(--foreground); width: 32px; height: 32px; cursor: pointer; }
        .ag-x:hover { background: var(--foreground); color: var(--background); }
        .ag-tabs { display: flex; border-bottom: 1px solid var(--border); }
        .ag-tab {
          flex: 1; background: transparent; border: 0; color: rgba(255,255,255,0.55);
          font-family: inherit; font-size: 12px; letter-spacing: .1em; padding: 11px; cursor: pointer;
          border-right: 1px solid var(--border);
        }
        .ag-tab:last-child { border-right: 0; }
        .ag-tab.is-on { color: var(--foreground); background: rgba(255,255,255,0.06); }
        /* Game/Movie toggle — flat segmented control, 1px borders. */
        .ag-kind { display: flex; border-bottom: 1px solid var(--border); }
        .ag-kind-tab {
          flex: 1; background: transparent; border: 0; color: rgba(255,255,255,0.5);
          font-family: inherit; font-size: 11px; letter-spacing: .14em; padding: 9px; cursor: pointer;
          border-right: 1px solid var(--border);
        }
        .ag-kind-tab:last-child { border-right: 0; }
        .ag-kind-tab.is-on { color: var(--foreground); background: rgba(255,255,255,0.1); }
        .ag-body { padding: 16px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; }
        .ag-row { display: flex; gap: 12px; }
        .ag-field { display: flex; flex-direction: column; gap: 6px; flex: 1; }
        .ag-field > span { font-size: 10px; letter-spacing: .12em; color: rgba(255,255,255,0.5); }
        .ag-field input, .ag-field select, .ag-field textarea {
          background: transparent; border: 1px solid var(--border); outline: none;
          color: var(--foreground); font-family: inherit; font-size: 12px;
          letter-spacing: .03em; padding: 9px 11px; resize: vertical;
        }
        .ag-field textarea { font-family: var(--font-mono, ui-monospace, monospace); line-height: 1.5; }
        .ag-field input::placeholder, .ag-field textarea::placeholder { color: rgba(255,255,255,0.35); }

        /* Autocomplete dropdown (flat, 1px border, no shadow — Nothing) */
        .ag-suggest-field { position: relative; }
        .ag-input-wrap { position: relative; display: flex; }
        .ag-input-wrap input { flex: 1; }
        .ag-spin { position: absolute; right: 12px; top: 50%; transform: translateY(-50%);
          color: rgba(255,255,255,0.5); font-size: 20px; line-height: 1; pointer-events: none;
          animation: ag-blink .9s steps(2, start) infinite; }
        @keyframes ag-blink { 50% { opacity: 0; } }
        .ag-suggest {
          position: absolute; top: 100%; left: 0; right: 0; z-index: 5;
          margin: 0; padding: 0; list-style: none;
          background: var(--background); border: 1px solid var(--border); border-top: 0;
          max-height: 220px; overflow-y: auto;
        }
        .ag-suggest-item {
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          width: 100%; text-align: left;
          background: transparent; border: 0; border-bottom: 1px solid var(--border);
          color: var(--foreground); font-family: inherit; font-size: 12px;
          letter-spacing: .02em; padding: 10px 12px; cursor: pointer;
        }
        .ag-suggest li:last-child .ag-suggest-item { border-bottom: 0; }
        .ag-suggest-item.is-active { background: var(--foreground); color: var(--background); }
        .ag-suggest-poster {
          width: 26px; height: 39px; object-fit: cover; flex: 0 0 auto;
          border: 1px solid var(--border); background: rgba(255,255,255,0.05);
        }
        .ag-suggest-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ag-suggest-year { font-family: var(--font-mono, ui-monospace, monospace); font-size: 11px; opacity: .65; }

        .ag-submit {
          margin-top: 4px; background: transparent; border: 1px solid var(--border);
          color: var(--foreground); font-family: inherit; font-size: 12px;
          letter-spacing: .07em; text-transform: uppercase; padding: 11px 16px; cursor: pointer;
          transition: background .15s ease, color .15s ease, transform .12s ease;
        }
        .ag-submit:hover:not(:disabled) { background: var(--foreground); color: var(--background); }
        .ag-submit:active:not(:disabled) { transform: scale(0.98); }
        .ag-submit:disabled { opacity: .4; cursor: not-allowed; }

        @media (prefers-reduced-motion: reduce) {
          .ag-spin { animation: none; }
          .ag-submit { transition: none; }
        }
      `}</style>
    </div>
  );
}
