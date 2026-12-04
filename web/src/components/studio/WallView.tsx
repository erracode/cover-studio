import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameView } from './types';

/**
 * Wall view — adapted from "Phantom Infinite Gallery".
 * A dense, dark grid of covers; the grid follows the cursor spotlight and a
 * card lifts into a centred focus with a typewritten caption on click.
 * Dragging pans the grid (inertia), pointer hover drives a radial spotlight.
 */
interface Props {
  games: GameView[];
}

interface Focus {
  game: GameView;
  rect: DOMRect;
}

export default function WallView({ games }: Props) {
  const gridRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [typed, setTyped] = useState('');

  // Panning state
  const pan = useRef({ x: 0, y: 0, dragging: false, startX: 0, startY: 0, ox: 0, oy: 0 });
  const [offset, setOffset] = useState({ x: 0, y: 0 });

  // Spotlight
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onMove = (e: MouseEvent) => {
      stage.style.setProperty('--mx', e.clientX + 'px');
      stage.style.setProperty('--my', e.clientY + 'px');
    };
    stage.addEventListener('mousemove', onMove);
    return () => stage.removeEventListener('mousemove', onMove);
  }, []);

  // Pan handlers
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('.wall-card')) return;
      pan.current.dragging = true;
      pan.current.startX = e.clientX;
      pan.current.startY = e.clientY;
      pan.current.ox = offset.x;
      pan.current.oy = offset.y;
      stage.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!pan.current.dragging) return;
      setOffset({
        x: pan.current.ox + (e.clientX - pan.current.startX),
        y: pan.current.oy + (e.clientY - pan.current.startY),
      });
    };
    const up = () => { pan.current.dragging = false; };
    stage.addEventListener('pointerdown', down);
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    return () => {
      stage.removeEventListener('pointerdown', down);
      stage.removeEventListener('pointermove', move);
      stage.removeEventListener('pointerup', up);
      stage.removeEventListener('pointercancel', up);
    };
  }, [offset.x, offset.y]);

  // Typewriter caption on focus
  useEffect(() => {
    if (!focus) { setTyped(''); return; }
    const full = `${focus.game.title} — ${focus.game.platform} · ${focus.game.year}`;
    setTyped('');
    let i = 0;
    const id = window.setInterval(() => {
      i++;
      setTyped(full.slice(0, i));
      if (i >= full.length) window.clearInterval(id);
    }, 26);
    return () => window.clearInterval(id);
  }, [focus]);

  // Esc closes focus
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFocus(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const loop = useMemo(() => {
    // Repeat the set so the wall feels infinite; cap for perf.
    if (!games.length) return [];
    const repeats = Math.max(2, Math.ceil(120 / games.length));
    return Array.from({ length: repeats }).flatMap((_, r) =>
      games.map((g, i) => ({ g, key: `${r}-${i}` })),
    );
  }, [games]);

  return (
    <div className="wall-stage" ref={stageRef}>
      <div
        className="wall-grid"
        ref={gridRef}
        style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
      >
        {loop.map(({ g, key }) => (
          <button
            key={key}
            className="wall-card"
            type="button"
            onClick={(e) =>
              setFocus({ game: g, rect: e.currentTarget.getBoundingClientRect() })
            }
            aria-label={g.title}
          >
            {g.front ? (
              <img src={g.front} alt={g.title} loading="lazy" />
            ) : (
              <div className="wall-empty" />
            )}
            <span className="wall-label data">{g.platform} · {g.year}</span>
          </button>
        ))}
      </div>
      <div className="wall-spotlight" />
      <div className="wall-vignette" />

      {focus && (
        <div className="wall-focus-dim" onClick={() => setFocus(null)}>
          <div
            className="wall-focus-card"
            onClick={(e) => e.stopPropagation()}
            style={{ ['--from-x' as string]: focus.rect.left, ['--from-y' as string]: focus.rect.top }}
          >
            <img src={focus.game.front} alt={focus.game.title} />
            <div className="wall-focus-cap">
              <span className="typed data">{typed}<span className="caret" /></span>
              <span className="data wall-focus-sub">
                {focus.game.franchise} · {focus.game.category} · {focus.game.source ?? '—'}
              </span>
            </div>
          </div>
        </div>
      )}

      <style>{`
        .wall-stage {
          position: fixed; inset: 0; z-index: 1; background: #060607;
          overflow: hidden; cursor: grab; user-select: none; touch-action: none;
        }
        .wall-stage:active { cursor: grabbing; }
        .wall-grid {
          position: absolute; inset: -20%;
          display: grid; grid-template-columns: repeat(auto-fill, 150px);
          grid-auto-rows: 200px; gap: 14px; padding: 40px;
          align-content: start; justify-content: center;
          will-change: transform;
        }
        .wall-card {
          position: relative; background: #111; border: none; padding: 0;
          border-radius: 6px; overflow: hidden; cursor: pointer;
          transition: transform .25s cubic-bezier(.22,1,.36,1), filter .25s;
          filter: brightness(.55) saturate(.85);
        }
        .wall-card:hover { transform: scale(1.06); filter: brightness(1) saturate(1.1); z-index: 2; }
        .wall-card img { width: 100%; height: 100%; object-fit: cover; display: block; }
        .wall-empty { width: 100%; height: 100%; background: #1a1a1d; }
        .wall-label {
          position: absolute; left: 6px; bottom: 5px; font-size: 9px;
          color: rgba(255,255,255,.7); text-shadow: 0 1px 3px #000; letter-spacing: .5px;
        }
        .wall-spotlight {
          position: absolute; inset: 0; pointer-events: none; z-index: 3;
          background: radial-gradient(circle 300px at var(--mx,50%) var(--my,50%),
            rgba(255,85,136,.16) 0%, rgba(255,85,136,.05) 40%, transparent 70%);
          mix-blend-mode: screen;
        }
        .wall-vignette {
          position: absolute; inset: 0; pointer-events: none; z-index: 3;
          background: radial-gradient(ellipse at center, transparent 40%, rgba(0,0,0,.7) 100%);
        }
        .wall-focus-dim {
          position: fixed; inset: 0; z-index: 20; background: rgba(0,0,0,.86);
          backdrop-filter: blur(10px); display: flex; align-items: center;
          justify-content: center; cursor: zoom-out;
        }
        .wall-focus-card {
          width: min(420px, 70vw); animation: lift .5s cubic-bezier(.22,1,.36,1);
          cursor: default;
        }
        @keyframes lift {
          from { transform: translate(
            calc(var(--from-x, 0px) - 50vw), calc(var(--from-y, 0px) - 50vh)) scale(.3);
            opacity: 0; }
          to { transform: none; opacity: 1; }
        }
        .wall-focus-card img {
          width: 100%; aspect-ratio: 3/4; object-fit: cover; border-radius: 10px;
          box-shadow: 0 40px 90px -30px #000, 0 0 0 1px var(--line);
        }
        .wall-focus-cap { margin-top: 18px; }
        .typed { font-size: 14px; color: var(--fg); letter-spacing: .3px; }
        .caret {
          display: inline-block; width: 7px; height: 14px; background: var(--accent);
          margin-left: 2px; vertical-align: middle; animation: blink .8s steps(1) infinite;
        }
        @keyframes blink { 50% { opacity: 0; } }
        .wall-focus-sub { display: block; margin-top: 8px; font-size: 11px; color: var(--muted); }
      `}</style>
    </div>
  );
}
