import { useMemo, useState } from 'react';
import type { GameView } from './types';

/**
 * PrintView — a print sheet with front + back tiles and acrylic cut guides.
 * Lets you eyeball what a batch looks like before sending to the printer.
 * Uses window.print() with an @media print stylesheet for a clean output.
 */
interface Props {
  games: GameView[];
  selected: GameView | null;
  onSelect: (g: GameView) => void;
}

const PER_ROW = 4;

export default function PrintView({ games, selected, onSelect }: Props) {
  const [layout, setLayout] = useState<'front-back' | 'front-only'>('front-back');
  const [bleed, setBleed] = useState(true);

  // Build pair tiles: each game -> [front, back] (or just front).
  const tiles = useMemo(() => {
    const out: { game: GameView; side: 'front' | 'back' }[] = [];
    const list = selected && !games.some((g) => g.id === selected.id) ? [selected, ...games] : games;
    for (const g of list) {
      out.push({ game: g, side: 'front' });
      if (layout === 'front-back') out.push({ game: g, side: 'back' });
    }
    return out;
  }, [games, selected, layout]);

  return (
    <div className="pr">
      <div className="pr-toolbar">
        <div className="pr-info">
          <span className="eyebrow">Hoja de impresión</span>
          <span className="data pr-count">
            {games.length} juegos · {tiles.length} caras
          </span>
        </div>
        <div className="pr-controls">
          <div className="pr-seg">
            <button className={layout === 'front-back' ? 'on' : ''} onClick={() => setLayout('front-back')} type="button">Frente + Contra</button>
            <button className={layout === 'front-only' ? 'on' : ''} onClick={() => setLayout('front-only')} type="button">Solo frente</button>
          </div>
          <label className="pr-check data">
            <input type="checkbox" checked={bleed} onChange={(e) => setBleed(e.target.checked)} />
            Guías de corte
          </label>
          <button className="pr-print" onClick={() => window.print()} type="button">Imprimir</button>
        </div>
      </div>

      <div className="pr-sheet">
        {tiles.map(({ game, side }, i) => (
          <figure
            key={`${game.id}-${side}-${i}`}
            className={`pr-tile ${bleed ? 'bleed' : ''} ${side === 'back' ? 'is-back' : ''}`}
            onClick={() => onSelect(game)}
          >
            <div className="pr-img">
              {side === 'front'
                ? game.front
                  ? <img src={game.front} alt={`${game.title} frente`} loading="lazy" />
                  : <div className="pr-miss" />
                : game.back
                  ? <img src={game.back} alt={`${game.title} contra`} loading="lazy" />
                  : <div className="pr-miss pr-miss-text"><span className="data">sin contra</span></div>}
            </div>
            <figcaption className="data">
              {game.platform} · {game.title}
              <span className="pr-side">{side === 'front' ? 'F' : 'C'}</span>
            </figcaption>
          </figure>
        ))}
      </div>

      <style>{`
        .pr { padding: 28px; max-width: 1200px; margin: 0 auto; }
        .pr-toolbar {
          display: flex; align-items: center; justify-content: space-between;
          gap: 16px; margin-bottom: 26px; flex-wrap: wrap;
        }
        .pr-info { display: flex; flex-direction: column; gap: 4px; }
        .pr-count { color: var(--muted); font-size: 12px; }
        .pr-controls { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
        .pr-seg { display: inline-flex; background: var(--bg-elev); border: 1px solid var(--line); border-radius: 8px; padding: 3px; }
        .pr-seg button {
          font-family: var(--font-ui); font-size: 12px; padding: 6px 14px;
          border: none; background: transparent; color: var(--muted);
          border-radius: 6px; cursor: pointer;
        }
        .pr-seg button.on { background: var(--fg); color: var(--bg); }
        .pr-check { font-size: 12px; color: var(--muted); display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
        .pr-print {
          font-family: var(--font-mono); font-size: 12px; color: var(--bg);
          background: var(--accent); border: none; border-radius: 8px;
          padding: 8px 18px; cursor: pointer; font-weight: 600;
        }

        .pr-sheet {
          display: grid; grid-template-columns: repeat(${PER_ROW}, 1fr);
          gap: 18px; background: #f4f2ee; padding: 24px; border-radius: 12px;
        }
        .pr-tile { margin: 0; cursor: pointer; }
        .pr-img {
          position: relative; aspect-ratio: 3/4; overflow: hidden;
          border-radius: 3px; background: #ddd;
        }
        .pr-tile.bleed .pr-img {
          outline: 1px dashed rgba(255,85,136,.6);
          outline-offset: 6px;
        }
        .pr-img img { width: 100%; height: 100%; object-fit: cover; display: block; }
        .pr-miss { width: 100%; height: 100%; background: #e2e0db; }
        .pr-miss-text { display: flex; align-items: center; justify-content: center; }
        .pr-miss-text span { color: #aaa; font-size: 10px; }
        .pr-tile figcaption {
          display: flex; justify-content: space-between; align-items: center; gap: 6px;
          font-size: 9px; color: #333; margin-top: 5px; letter-spacing: .2px;
          overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
        }
        .pr-side {
          flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center;
          width: 15px; height: 15px; border-radius: 3px; font-size: 9px;
          background: #333; color: #f4f2ee; font-weight: 700;
        }
        .pr-tile.is-back .pr-side { background: var(--accent); color: #fff; }

        @media (max-width: 720px) {
          .pr-sheet { grid-template-columns: repeat(2, 1fr); padding: 12px; gap: 10px; }
        }

        @media print {
          body * { visibility: hidden; }
          .pr, .pr * { visibility: visible; }
          .pr { position: absolute; inset: 0; padding: 0; }
          .pr-toolbar { display: none; }
          .pr-sheet { border-radius: 0; gap: 8mm; padding: 8mm; background: #fff; }
          .pr-tile.bleed .pr-img { outline-color: #bbb; }
        }
      `}</style>
    </div>
  );
}
