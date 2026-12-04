import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import type { GameView } from './types';
import { colorFor } from './types';
import PhantomGallery from '../primitives/PhantomGallery';
import CoverGrid from '../primitives/CoverGrid';
import GameCase3D from '../primitives/GameCase3D';
import AcrylicKeychain from '../primitives/AcrylicKeychain';
import CoverFixer from './CoverFixer';
import AddGames from './AddGames';
import EditGame from './EditGame';
import Toast, { type ToastState } from './Toast';
import { bindSound, isMuted, setMuted, sfx } from '../../lib/sound';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';

interface Props {
  games: GameView[];
}

type OverlayView = 'case' | 'keychain';

const toUrl = (p?: string) => (p ? (p.startsWith('/') || p.startsWith('http') ? p : '/' + p) : undefined);

/** GameView → PhantomGallery Item. `src` is the unique front path (used to map back). */
function toItem(g: GameView) {
  return {
    title: g.franchise || g.title,
    src: toUrl(g.front) ?? g.id,
    year: g.year,
    desc: `${g.title} · ${g.platform} · ${g.category}`,
  };
}

/** Same but carries the game id so the selection checkbox can work. */
function toItemWithId(g: GameView) {
  return { ...toItem(g), id: g.id, hasBack: g.hasBack };
}

export default function Studio({ games: seedGames }: Props) {
  const [games, setGames] = useState<GameView[]>(seedGames);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<OverlayView>('case');
  const [muted, setMutedState] = useState(false);
  const loadedSelection = useRef(false);
  // Print selection — persisted to localStorage (no server writes).
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [printing, setPrinting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [viewMode, setViewMode] = useState<'gallery' | 'grid'>('grid');
  const [fixing, setFixing] = useState(false);
  // Print fit (modo de impresión):
  //   fill    = NORMAL: llena el slot recortando lo mínimo (con marcas de corte).
  //   stretch = ESTIRADO: llena deformando (sin recorte; rostros se alargan).
  //   poster  = POSTER LIMPIO: llena recortando, SIN marcas ni labels.
  //   art     = ARTE COMPLETO: arte entero sobre blanco (sin recorte).
  //   smart   = INTELIGENTE: estira <5% imperceptible, recorta minimo, sin bandas.
  const [printFit, setPrintFit] = useState<'fill' | 'contain' | 'stretch' | 'poster' | 'art' | 'smart'>('fill');
  const FIT_LABEL: Record<string, string> = { fill: 'NORMAL', contain: 'AJUSTAR', stretch: 'ESTIRADO', poster: 'POSTER', art: 'ARTE', smart: 'INTELIGENTE' };
  // Llavero físico: 'old' = 28x47 (PS2/PS3/Xbox), 'new' = 32x46 (PS4/PS5/Switch).
  // 'std' es legacy (mismo tamaño que new) y ya no se ofrece en el dropdown.
  const [printSize, setPrintSize] = useState<'std' | 'new' | 'old' | 'auto'>('auto');
  const SIZE_LABEL: Record<string, string> = { auto: 'AUTO', std: '32×46', new: '32×46', old: '28×47' };
  // Local front overrides after a Cover Fixer apply (cache-busted URL per id).
  const [fronts, setFronts] = useState<Record<string, string>>({});
  const [backs, setBacks] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const LS_KEY = 'cover-studio.selection';

  const showToast = (kind: 'ok' | 'err', msg: string) =>
    setToast({ id: Date.now(), kind, msg });

  // Refetch the manifest WITHOUT a page reload (keeps selection + scroll).
  const refreshGames = useCallback(async () => {
    setRefreshing(true);
    try {
      const r = await fetch('/api/games/list', { cache: 'no-store' });
      const d = await r.json();
      if (d.ok && Array.isArray(d.games)) setGames(d.games);
      return d.ok ? d.games.length : 0;
    } catch {
      return 0;
    } finally {
      setRefreshing(false);
    }
  }, []);

  // After adding games the scraper runs in the background; poll a few times so
  // fresh art appears on its own (feedback instead of "reload manually").
  const pollForScrape = useCallback(async (cycles = 6) => {
    for (let i = 0; i < cycles; i++) {
      await new Promise((r) => setTimeout(r, 2500));
      await refreshGames();
    }
  }, [refreshGames]);

  // Sound keyboard/UI wiring — mount once.
  useEffect(() => {
    bindSound();
    setMutedState(isMuted());
  }, []);

  // Escape closes the overlay (or clears search if no overlay is open).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (selectedId) { sfx.close(); setSelectedId(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId]);

  // Load persisted selection from localStorage once.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const ids = JSON.parse(raw);
        if (Array.isArray(ids)) setPicked(new Set(ids.filter((x) => typeof x === 'string')));
      }
    } catch { /* ignore */ }
    loadedSelection.current = true;
  }, []);

  // Persist to localStorage on every change (synchronous, no reload).
  useEffect(() => {
    if (!loadedSelection.current) return;
    try { localStorage.setItem(LS_KEY, JSON.stringify([...picked])); } catch { /* ignore */ }
  }, [picked]);

  const togglePick = (id: string) => {
    sfx.select();
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Generate a single 1:1 PDF: each cover immediately followed by its back.
  const doPrint = async () => {
    if (printing || picked.size === 0) return;
    setPrinting(true);
    sfx.open();
    // Open the tab synchronously on click so the popup blocker doesn't kill it.
    const win = window.open('', '_blank');
    try {
      const r = await fetch('/api/print', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [...picked], fit: printFit, size: printSize }),
      });
      const d = await r.json();
      if (d.ok && d.file && win) win.location.href = d.file + '?t=' + Date.now();
      else win?.close();
    } catch {
      win?.close();
    } finally {
      setPrinting(false);
    }
  };

  // Download the RAW cover JPGs (front+back) of the current selection as one ZIP.
  const doDownload = async () => {
    if (downloading || picked.size === 0) return;
    setDownloading(true);
    sfx.open();
    try {
      const ids = [...picked].join(',');
      const url = `/api/export/download?ids=${encodeURIComponent(ids)}&side=both`;
      const r = await fetch(url);
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d?.error || `error ${r.status}`);
      }
      const blob = await r.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = `covers-${Date.now()}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(href);
      showToast('ok', `Descargando ${picked.size} juego(s)`);
    } catch (e) {
      showToast('err', String(e instanceof Error ? e.message : e));
    } finally {
      setDownloading(false);
    }
  };

  // Effective games: apply local front overrides from the Cover Fixer.
  const gamesView = useMemo(
    () => games.map((g) => {
      if (!fronts[g.id] && !backs[g.id]) return g;
      return { ...g, front: fronts[g.id] ?? g.front, back: backs[g.id] ?? g.back };
    }),
    [games, fronts, backs],
  );

  const selected = useMemo(    () => gamesView.find((g) => g.id === selectedId) ?? null,
    [gamesView, selectedId],
  );

  // Map a clicked gallery Item back to its GameView via the unique front path.
  const onPick = (item: { src: string }) => {
    const g = gamesView.find((x) => toUrl(x.front) === item.src) ?? gamesView.find((x) => x.id === item.src);
    if (!g) return;
    sfx.open();
    setSelectedId(g.id);
    setOverlay('case');
  };

  const closeOverlay = () => { sfx.close(); setSelectedId(null); };

  const goKeychain = () => { sfx.navigate(); setOverlay('keychain'); };
  const goCase = () => { sfx.close(); setOverlay('case'); };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setMutedState(next);
    if (!next) sfx.tap();
  };

  const idx = selected ? gamesView.findIndex((g) => g.id === selected.id) : -1;
  const step = (dir: number) => {
    if (!gamesView.length) return;
    const base = idx < 0 ? 0 : idx;
    const next = (base + dir + gamesView.length) % gamesView.length;
    sfx.select();
    setSelectedId(gamesView[next].id);
    setOverlay('case');
  };

  // Library: everything with a front cover. The print deliverable is
  // front-only (`--side front`), so a back is NOT required to be selectable.
  const printable = useMemo(
    () => gamesView.filter((g) => g.hasFront),
    [gamesView],
  );
  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const src = q
      ? printable.filter((g) => `${g.title} ${g.franchise} ${g.platform}`.toLowerCase().includes(q))
      : printable;
    return src.map(toItemWithId);
  }, [printable, query]);

  const pickedCount = useMemo(
    () => printable.filter((g) => picked.has(g.id)).length,
    [printable, picked],
  );

  return (
    <div className="cs-root">
      {/* ── GALERÍA (vista principal para explorar todo) ─────────────────── */}
      {viewMode === 'gallery' ? (
        <PhantomGallery
          items={visibleItems}
          onSelect={onPick}
          selectedIds={picked}
          onToggleSelect={togglePick}
        />
      ) : (
        <CoverGrid
          items={visibleItems}
          onSelect={onPick}
          selectedIds={picked}
          onToggleSelect={togglePick}
        />
      )}

      {/* ── Barra flotante mínima: búsqueda + contador + sonido ──────────── */}
      <div className="cs-topbar">
        <div className="cs-top-actions">
          <div className="cs-search">
            <input
              type="search"
              placeholder="BUSCAR..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Buscar juego"
            />
            <span className="cs-count data">{pickedCount}/{printable.length}</span>
            {pickedCount > 0 && (
              <button
                type="button"
                className="cs-clear"
                onClick={() => { sfx.close(); setPicked(new Set()); }}
                title="Deseleccionar todo"
                aria-label="Limpiar selección"
              >
                ×
              </button>
            )}
          </div>
          <button
            type="button"
            className="cs-add"
            onClick={() => setAdding(true)}
            title="Agregar juegos (uno o una lista)"
          >
            + AGREGAR
          </button>
          <button
            type="button"
            className={`cs-refresh${refreshing ? ' is-busy' : ''}`}
            onClick={async () => {
              const n = await refreshGames();
              showToast('ok', `Lista actualizada (${n})`);
            }}
            disabled={refreshing}
            title="Recargar la lista sin salir de la vista"
          >
            {refreshing ? '↻' : '↻ ACTUALIZAR'}
          </button>
          <button
            type="button"
            className="cs-toggle"
            onClick={() => setViewMode((m) => (m === 'grid' ? 'gallery' : 'grid'))}
            title={viewMode === 'grid' ? 'Cambiar a galería 3D' : 'Cambiar a vista simple'}
            aria-pressed={viewMode === 'gallery'}
          >
            {viewMode === 'grid' ? '3D' : 'GRID'}
          </button>
          <button
            type="button"
            className="cs-print"
            disabled={pickedCount === 0 || downloading}
            onClick={doDownload}
            title={pickedCount === 0 ? 'Seleccioná al menos un juego' : 'Descargar las imágenes (frente+reverso) en un ZIP'}
          >
            {downloading ? 'DESCARGANDO…' : `DESCARGAR${pickedCount > 0 ? ` (${pickedCount})` : ''}`}
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="cs-print"
                disabled={pickedCount === 0 || printing}
                title={pickedCount === 0 ? 'Seleccioná al menos un juego' : 'Elegí opciones y generá la hoja 1:1'}
              >
                {printing ? 'GENERANDO…' : `IMPRIMIR ${pickedCount > 0 ? `(${pickedCount})` : ''}`}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="cs-menu">
              <DropdownMenuLabel>Llavero</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={printSize}
                onValueChange={(v) => setPrintSize(v as 'std' | 'new' | 'old' | 'auto')}
              >
                <DropdownMenuRadioItem value="auto">AUTO · separa por consola (recomendado)</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="old">Viejo · 28×47 mm (PS2/PS3/Xbox)</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="new">Moderno · 32×46 mm (PS4/PS5/Switch)</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Modo de impresión{printSize === 'auto' ? ' · AUTO decide solo' : ''}</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={printSize === 'auto' ? 'auto-mode' : printFit}
                onValueChange={(v) => setPrintFit(v as 'fill' | 'contain' | 'stretch' | 'poster' | 'art' | 'smart')}
              >
                <DropdownMenuRadioItem value="smart" disabled={printSize === 'auto'}>Inteligente · sin bandas, casi sin recorte</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="fill" disabled={printSize === 'auto'}>Normal · llena, recorta mínimo</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="contain" disabled={printSize === 'auto'}>Ajustar · arte completo en color</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="stretch" disabled={printSize === 'auto'}>Estirado · llena deformando</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="poster" disabled={printSize === 'auto'}>Poster limpio · sin labels</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="art" disabled={printSize === 'auto'}>Arte completo · sin recorte (blanco)</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="cs-generate"
                onSelect={() => doPrint()}
                disabled={pickedCount === 0 || printing}
              >
                ▸ Generar hoja · {printSize === 'auto' ? 'AUTO · por consola' : `${SIZE_LABEL[printSize]} · ${FIT_LABEL[printFit]}`}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            size="icon"
            variant="ghost"
            aria-label={muted ? 'Activar sonido' : 'Silenciar'}
            onClick={toggleMute}
            title={muted ? 'Activar sonido' : 'Silenciar'}
          >
            <span className="text-xs font-medium tracking-wide">{muted ? 'OFF' : 'SFX'}</span>
          </Button>
        </div>
      </div>

      {/* ── OVERLAY: caja PS2 → llavero ─────────────────────────────────── */}
      {selected && (
        <div className="cs-overlay">
          <Button
            className="cs-back"
            variant="ghost"
            onClick={closeOverlay}
          >
            ‹ Galería
          </Button>
          <div className="cs-actions">
            <button
              type="button"
              className="cs-act"
              onClick={() => { sfx.open(); setEditing(true); }}
              title="Editar datos del juego"
            >
              EDITAR
            </button>
            <button
              type="button"
              className="cs-act"
              onClick={() => { sfx.open(); setFixing(true); }}
              title="Cambiar el arte de la portada"
            >
              CAMBIAR ARTE
            </button>
          </div>

          {overlay === 'case' && (
            <GameCase3D
              key={selected.id}
              front={toUrl(selected.front)}
              back={toUrl(selected.back)}
              title={selected.title}
              franchise={selected.franchise}
              platform={selected.platform}
              year={selected.year}
              category={selected.category}
              accent={colorFor(selected.franchise || selected.id)}
              onKeychain={goKeychain}
            />
          )}

          {overlay === 'keychain' && (
            <div className="cs-keychain">
              <div className="cs-lanyard-host">
                <AcrylicKeychain
                  key={selected.id}
                  front={toUrl(selected.front)}
                  back={toUrl(selected.back)}
                  title={selected.title}
                  onCase={goCase}
                  onClose={closeOverlay}
                />
              </div>
              <div className="cs-key-meta">
                <Badge variant="secondary">{selected.franchise}</Badge>
                <span className="cs-k-sub">{selected.title} · {selected.platform}</span>
              </div>
            </div>
          )}

          {/* Navegación entre juegos dentro del overlay */}
          <Button
            size="icon"
            variant="ghost"
            className="cs-arrow cs-arrow-l"
            onClick={() => step(-1)}
            aria-label="Anterior"
          >
            ‹
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="cs-arrow cs-arrow-r"
            onClick={() => step(1)}
            aria-label="Siguiente"
          >
            ›
          </Button>

          {fixing && (
            <CoverFixer
              game={selected}
              onClose={() => setFixing(false)}
              onApplied={(frontUrl) => {
                setFronts((prev) => ({ ...prev, [selected.id]: frontUrl }));
                setFixing(false);
                sfx.select();
                showToast('ok', 'Portada actualizada');
              }}
              onBackApplied={(backUrl) => {
                setBacks((prev) => ({ ...prev, [selected.id]: backUrl }));
                sfx.select();
                showToast('ok', 'Reverso actualizado');
              }}
              onBulkApplied={({ ok, err }) => {
                sfx.select();
                showToast(err ? 'err' : 'ok', `Multicarga: ${ok} ok${err ? `, ${err} con error` : ''}`);
                refreshGames();
              }}
            />
          )}

          {editing && (
            <EditGame
              game={selected}
              onClose={() => setEditing(false)}
              onSaved={(patch) => {
                setGames((prev) => prev.map((g) => (g.id === selected.id ? { ...g, ...patch } : g)));
                setEditing(false);
              }}
              onToast={showToast}
            />
          )}
        </div>
      )}

      {adding && (
        <AddGames
          onClose={() => setAdding(false)}
          onToast={showToast}
          onAdded={async (count) => {
            setAdding(false);
            showToast('ok', `${count} agregado(s). Buscando arte…`);
            await refreshGames();
            pollForScrape();
          }}
        />
      )}

      <Toast toast={toast} onDone={() => setToast(null)} />

      <style>{`
        .cs-root {
          position: fixed; inset: 0; overflow: hidden;
          background: var(--background); color: var(--foreground);
          font-family: var(--font-ui, 'Geist Pixel', ui-monospace, monospace);
        }

        /* Top bar — header sticky a todo el ancho */
        .cs-topbar {
          position: fixed; top: 0; left: 0; right: 0; z-index: 400;
          display: flex; align-items: center; justify-content: flex-end;
          height: 60px; padding: 0 22px;
          background: var(--background);
          border-bottom: 1px solid var(--border);
          pointer-events: none;
        }
        .cs-top-actions { display: flex; gap: 10px; pointer-events: auto; align-items: stretch; flex-wrap: wrap; justify-content: flex-end; }

        /* Search + selection counter (flat, 1px border, mono) */
        .cs-search {
          display: flex; align-items: stretch;
          border: 1px solid var(--border);
          background: transparent;
        }
        .cs-search input {
          width: 200px;
          background: transparent; border: 0; outline: none;
          color: var(--foreground);
          font-family: var(--font-ui, 'Geist Pixel', ui-monospace, monospace);
          font-size: 12px; letter-spacing: .05em; text-transform: uppercase;
          padding: 8px 12px;
        }
        .cs-search input::placeholder { color: rgba(255,255,255,0.4); }
        .cs-search .cs-count {
          display: flex; align-items: center;
          padding: 0 12px;
          border-left: 1px solid var(--border);
          font-family: var(--font-mono, ui-monospace, monospace);
          font-size: 12px; color: rgba(255,255,255,0.65);
          white-space: nowrap;
        }
        .cs-search .cs-clear {
          display: flex; align-items: center; justify-content: center;
          width: 30px; align-self: stretch;
          background: transparent;
          border: none; border-left: 1px solid var(--border);
          color: rgba(255,255,255,0.55);
          font-size: 16px; line-height: 1; cursor: pointer;
          transition: background .15s ease, color .15s ease, transform .12s ease;
        }
        .cs-search .cs-clear:hover { background: var(--foreground); color: var(--background); }
        .cs-search .cs-clear:active { transform: scale(0.9); }
        @media (prefers-reduced-motion: reduce) {
          .cs-search .cs-clear { transition: none; }
        }

        /* Print button — flat, 1px border, Nothing-style */
        .cs-print {
          display: flex; align-items: center;
          background: transparent;
          border: 1px solid var(--border);
          color: var(--foreground);
          font-family: var(--font-ui, 'Geist Pixel', ui-monospace, monospace);
          font-size: 12px; letter-spacing: .06em; text-transform: uppercase;
          padding: 8px 14px; cursor: pointer;
          white-space: nowrap;
          transition: background .15s ease, color .15s ease;
        }
        .cs-print:hover:not(:disabled) { background: var(--foreground); color: var(--background); }
        .cs-print:active:not(:disabled) { transform: scale(0.96); }
        .cs-print:disabled { opacity: .35; cursor: not-allowed; }

        .cs-toggle {
          display: flex; align-items: center;
          background: transparent;
          border: 1px solid var(--border);
          color: var(--foreground);
          font-family: var(--font-ui, 'Geist Pixel', ui-monospace, monospace);
          font-size: 12px; letter-spacing: .06em; text-transform: uppercase;
          padding: 8px 14px; cursor: pointer;
          white-space: nowrap;
          transition: background .15s ease, color .15s ease;
        }
        .cs-toggle:hover { background: var(--foreground); color: var(--background); }

        /* Modo de impresión: LLENO (llena ventana) vs ARTE (completo) */
        .cs-fit, .cs-size {
          display: flex; align-items: center;
          background: transparent;
          border: 1px solid var(--border);
          color: var(--foreground);
          font-family: var(--font-ui, 'Geist Pixel', ui-monospace, monospace);
          font-size: 12px; letter-spacing: .06em; text-transform: uppercase;
          padding: 8px 14px; cursor: pointer;
          white-space: nowrap;
          transition: background .15s ease, color .15s ease, transform .12s ease;
        }
        .cs-fit:hover, .cs-size:hover { background: var(--foreground); color: var(--background); }
        .cs-fit:active, .cs-size:active { transform: scale(0.96); }
        .cs-size { border-right: none; }

        .cs-add {
          display: flex; align-items: center;
          background: transparent;
          border: 1px solid var(--border);
          color: var(--foreground);
          font-family: var(--font-ui, 'Geist Pixel', ui-monospace, monospace);
          font-size: 12px; letter-spacing: .06em; text-transform: uppercase;
          padding: 8px 14px; cursor: pointer;
          white-space: nowrap;
          transition: background .15s ease, color .15s ease;
        }
        .cs-add:hover { background: var(--foreground); color: var(--background); }

        .cs-refresh {
          display: flex; align-items: center;
          background: transparent;
          border: 1px solid var(--border);
          color: var(--foreground);
          font-family: var(--font-ui, 'Geist Pixel', ui-monospace, monospace);
          font-size: 12px; letter-spacing: .06em; text-transform: uppercase;
          padding: 8px 14px; cursor: pointer;
          white-space: nowrap;
          transition: background .15s ease, color .15s ease, transform .12s ease;
        }
        .cs-refresh:hover:not(:disabled) { background: var(--foreground); color: var(--background); }
        .cs-refresh:active:not(:disabled) { transform: scale(0.96); }
        .cs-refresh:disabled { opacity: .55; cursor: wait; }

        /* Overlay (caja / llavero) — flat OLED, sin gradientes (Nothing).
           z-index 450: ABOVE the 400 topbar so its opaque header never covers
           the ‹ Galería / CAMBIAR ARTE buttons; BELOW the 500 CoverFixer. */
        .cs-overlay {
          position: fixed; inset: 0; z-index: 450;
          background: var(--background);
          display: flex; align-items: center; justify-content: center;
          animation: cs-fade .25s ease-out;
        }
        @keyframes cs-fade { from { opacity: 0; } to { opacity: 1; } }
        .cs-back { position: absolute; top: 20px; left: 22px; z-index: 10; }
        .cs-actions {
          position: absolute; top: 20px; right: 22px; z-index: 10;
          display: flex; gap: 8px;
        }
        .cs-act {
          background: transparent; border: 1px solid var(--border); color: var(--foreground);
          font-family: var(--font-ui, 'Geist Pixel', ui-monospace, monospace);
          font-size: 11px; letter-spacing: .08em; text-transform: uppercase;
          padding: 9px 14px; cursor: pointer;
          transition: background .15s ease, color .15s ease, transform .12s ease;
        }
        .cs-act:hover { background: var(--foreground); color: var(--background); }
        .cs-act:active { transform: scale(0.96); }

        /* Botones flotantes: superficie plana con borde (sin blur ni sombra) */
        .cs-top-actions button,
        .cs-back,
        .cs-arrow {
          background: transparent;
          border: 1px solid var(--border);
          color: var(--foreground);
        }
        .cs-top-actions button:hover,
        .cs-back:hover,
        .cs-arrow:hover {
          background: var(--accent);
          color: var(--accent-foreground);
        }

        /* Keychain overlay */
        .cs-keychain {
          position: absolute; inset: 0;
          display: flex; flex-direction: column;
          align-items: center; justify-content: center;
          padding: 72px 24px 32px;
          gap: 4px;
        }
        .cs-lanyard-host {
          position: relative; flex: 1 1 auto; width: 100%; min-height: 0;
          display: flex; align-items: center; justify-content: center;
        }
        .cs-key-meta {
          flex: 0 0 auto;
          display: flex; flex-direction: column; align-items: center; gap: 8px;
          text-align: center; padding-top: 8px;
        }
        .cs-k-sub { font-family: var(--font-mono, monospace); font-size: 12px; color: rgba(255,255,255,0.6); }

        /* Arrows */
        .cs-arrow {
          position: absolute; top: 50%; transform: translateY(-50%); z-index: 10;
          font-size: 20px !important; line-height: 1;
        }
        .cs-arrow-l { left: 24px; } .cs-arrow-r { right: 24px; }
        .cs-arrow:hover { transform: translateY(-50%) !important; }

        @media (max-width: 560px) {
          .cs-arrow-l { left: 10px; } .cs-arrow-r { right: 10px; }
        }
      `}</style>
    </div>
  );
}
