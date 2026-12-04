import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameView } from './types';
import { colorFor } from './types';

/**
 * Shelf view — adapted from "3D Book Carousel Reading Mode".
 * Spine-forward shelf; the centered game expands into a front/back spread.
 * Simplified vs the original RAF morph for stability across filter changes:
 * a horizontal snap-scroll track + CSS 3D spread on the active card.
 */
interface Props {
  games: GameView[];
  onOpen?: (g: GameView) => void;
}

const CARD_W = 150;
const GAP = 18;

export default function ShelfView({ games, onOpen }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setActive(0);
    setOpen(false);
  }, [games.length]);

  const scrollToIdx = useCallback((i: number) => {
    const track = trackRef.current;
    if (!track) return;
    const target = i * (CARD_W + GAP) - track.clientWidth / 2 + CARD_W / 2;
    track.scrollTo({ left: target, behavior: 'smooth' });
    setActive(i);
    setOpen(false);
  }, []);

  const onScroll = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const center = track.scrollLeft + track.clientWidth / 2;
    const idx = Math.round((center - CARD_W / 2) / (CARD_W + GAP));
    setActive(Math.max(0, Math.min(games.length - 1, idx)));
  }, [games.length]);

  const activeGame = games[active];

  if (!games.length) return <EmptyShelf />;

  return (
    <div className="shelf">
      <div className="shelf-titlebar">
        <span className="eyebrow">Estantería</span>
        <h2>{activeGame?.title ?? ''}</h2>
        <span className="data shelf-meta">
          {activeGame?.platform} · {activeGame?.year} · {activeGame?.franchise}
        </span>
      </div>

      <div className="shelf-scene">
        <div className="shelf-track" ref={trackRef} onScroll={onScroll}>
          {games.map((g, i) => {
            const isActive = i === active;
            return (
              <button
                key={g.id}
                className={`book ${isActive ? 'active' : ''}`}
                style={
                  {
                    '--spine': colorFor(g.franchise),
                    transform: isActive ? 'translateY(-10px)' : 'none',
                  } as React.CSSProperties
                }
                onClick={() => (isActive ? (setOpen((o) => !o), onOpen?.(g)) : scrollToIdx(i))}
                type="button"
                aria-label={g.title}
              >
                <div className="book-face">
                  {g.front ? (
                    <img src={g.front} alt={g.title} loading="lazy" />
                  ) : (
                    <div className="book-fallback" style={{ background: colorFor(g.franchise) }}>
                      <span>{g.title}</span>
                    </div>
                  )}
                  <div className="book-spine" />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {open && activeGame && (
        <div className="spread" onClick={() => setOpen(false)}>
          <div className="spread-inner" onClick={(e) => e.stopPropagation()}>
            <figure className="spread-face">
              {activeGame.front ? (
                <img src={activeGame.front} alt={`${activeGame.title} frente`} />
              ) : (
                <div className="spread-ui" style={{ background: colorFor(activeGame.franchise) }} />
              )}
              <figcaption className="data">FRENTE</figcaption>
            </figure>
            <figure className="spread-face">
              {activeGame.back ? (
                <img src={activeGame.back} alt={`${activeGame.title} contra`} />
              ) : (
                <div className="spread-ui spread-missing">
                  <span className="data">Sin contraportada</span>
                </div>
              )}
              <figcaption className="data">CONTRA</figcaption>
            </figure>
            <div className="spread-info">
              <h3>{activeGame.title}</h3>
              <p className="data">
                {activeGame.platform} · {activeGame.year} · {activeGame.source ?? '—'}
              </p>
              <button className="spread-close" onClick={() => setOpen(false)} type="button">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        .shelf { display: flex; flex-direction: column; height: 100%; min-height: 0; }
        .shelf-titlebar { text-align: center; padding: 8px 0 22px; }
        .shelf-titlebar h2 {
          font-family: var(--font-ui); font-size: 26px; font-weight: 600;
          margin: 8px 0 4px; letter-spacing: -0.01em;
        }
        .shelf-meta { color: var(--muted); font-size: 12px; }
        .shelf-scene {
          flex: 1; min-height: 0; display: flex; align-items: center;
          perspective: 1600px; overflow: hidden;
        }
        .shelf-track {
          display: flex; gap: ${GAP}px; align-items: flex-end;
          overflow-x: auto; overflow-y: hidden;
          padding: 40px calc(50% - ${CARD_W / 2}px) 60px;
          scroll-snap-type: x mandatory;
          scrollbar-width: none;
        }
        .shelf-track::-webkit-scrollbar { display: none; }
        .book {
          flex: 0 0 auto; width: ${CARD_W}px; background: none; border: none;
          padding: 0; cursor: pointer; scroll-snap-align: center;
          transition: transform .35s cubic-bezier(.22,1,.36,1);
          transform-style: preserve-3d;
        }
        .book-face {
          position: relative; width: 100%; aspect-ratio: 3/4;
          border-radius: 3px 6px 6px 3px; overflow: hidden;
          transform: rotateY(-18deg); transform-origin: left center;
          box-shadow: 14px 8px 26px -10px rgba(0,0,0,.7);
          transition: transform .35s cubic-bezier(.22,1,.36,1), box-shadow .35s;
        }
        .book.active .book-face {
          transform: rotateY(0deg);
          box-shadow: 6px 10px 40px -12px rgba(255,85,136,.35), 0 20px 50px -20px #000;
        }
        .book-face img { width: 100%; height: 100%; object-fit: cover; display: block; }
        .book-fallback {
          width: 100%; height: 100%; display: flex; align-items: flex-end;
          padding: 12px; color: #fff; font-size: 12px; font-weight: 600;
        }
        .book-spine {
          position: absolute; left: 0; top: 0; bottom: 0; width: 12px;
          background: var(--spine); opacity: .9;
          box-shadow: inset -3px 0 8px rgba(0,0,0,.4);
        }

        .spread {
          position: fixed; inset: 0; z-index: 50; background: rgba(0,0,0,.86);
          backdrop-filter: blur(8px); display: flex; align-items: center;
          justify-content: center; padding: 40px;
        }
        .spread-inner {
          display: flex; gap: 20px; align-items: stretch; max-width: 1000px;
          width: 100%; flex-wrap: wrap; justify-content: center;
        }
        .spread-face { margin: 0; width: 300px; }
        .spread-face img {
          width: 100%; aspect-ratio: 3/4; object-fit: cover; border-radius: 8px;
          box-shadow: 0 30px 60px -20px #000;
        }
        .spread-ui {
          width: 100%; aspect-ratio: 3/4; border-radius: 8px;
          display: flex; align-items: center; justify-content: center;
        }
        .spread-missing { background: var(--bg-elev); border: 1px dashed var(--line-strong); }
        .spread-missing span { color: var(--muted); font-size: 12px; }
        .spread-face figcaption { color: var(--muted); font-size: 10px; margin-top: 8px; text-align: center; letter-spacing: 2px; }
        .spread-info { width: 100%; text-align: center; margin-top: 4px; }
        .spread-info h3 { font-family: var(--font-ui); font-size: 22px; margin: 0 0 6px; }
        .spread-info p { color: var(--muted); font-size: 12px; margin: 0 0 16px; }
        .spread-close {
          font-family: var(--font-mono); font-size: 12px; color: var(--fg);
          background: transparent; border: 1px solid var(--line-strong);
          border-radius: 8px; padding: 8px 20px; cursor: pointer;
        }
        .spread-close:hover { border-color: var(--accent); color: var(--accent); }
      `}</style>
    </div>
  );
}

function EmptyShelf() {
  return (
    <div style={{ color: 'var(--muted)', textAlign: 'center', marginTop: 80 }}>
      Sin resultados con este filtro.
    </div>
  );
}
