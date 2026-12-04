import { useEffect, useState } from 'react';
import type { GameView } from './types';

/**
 * KeychainView — a physical-ish mock of the acrylic keychain.
 * Front/back flip on click, suspended from a ring + strap. Pure CSS 3D.
 * (A WebGL Lanyard variant can replace this later; this keeps the bundle small
 *  and renders reliably, which matters for a print-preview tool.)
 */
interface Props {
  game: GameView | null;
  games: GameView[];
  onSelect: (g: GameView) => void;
  /** Physical keychain size. 'new' = 32×46 (ratio 0.696), 'old' = 28×47 (0.596). */
  size?: 'new' | 'old';
  /** Print mode, mirrored onto the card image to preview fit. */
  fit?: 'fill' | 'stretch' | 'poster' | 'art';
}

const SIZE_RATIO: Record<string, string> = { new: '32 / 46', old: '28 / 47' };
const FIT_OBJECT: Record<string, 'cover' | 'contain' | 'fill'> = {
  fill: 'cover',
  poster: 'cover',
  stretch: 'fill',
  art: 'contain',
};

export default function KeychainView({ game, games, onSelect, size = 'new', fit = 'fill' }: Props) {
  const [flipped, setFlipped] = useState(false);
  const [finish, setFinish] = useState<'glossy' | 'matte'>('glossy');

  // Reset flip when the selected game changes.
  useEffect(() => setFlipped(false), [game?.id]);

  if (!game) {
    return <div className="kc-empty">Elegí un juego para previsualizar.</div>;
  }

  return (
    <div className="kc">
      <div className="kc-stage">
        <div className="kc-ring" aria-hidden />
        <div className="kc-clip" aria-hidden />
        <button
          className={`kc-card ${finish} ${flipped ? 'flipped' : ''}`}
          onClick={() => setFlipped((f) => !f)}
          type="button"
          aria-label="Girar llavero"
          style={{ aspectRatio: SIZE_RATIO[size] }}
        >
          <div className="kc-face kc-front">
            {game.front
              ? <img src={game.front} alt={`${game.title} frente`} style={{ objectFit: FIT_OBJECT[fit] }} />
              : <div className="kc-miss" />}
          </div>
          <div className="kc-face kc-back">
            {game.back ? <img src={game.back} alt={`${game.title} contra`} style={{ objectFit: FIT_OBJECT[fit] }} /> : (
              <div className="kc-miss kc-miss-text"><span className="data">Sin contraportada</span></div>
            )}
          </div>
          <span className="kc-hole" aria-hidden />
        </button>
      </div>

      <aside className="kc-panel">
        <span className="eyebrow">Vista física</span>
        <h2>{game.title}</h2>
        <p className="data kc-info">
          {game.platform} · {game.year} · {game.franchise}
        </p>

        <div className="kc-controls">
          <div className="kc-seg">
            <button className={finish === 'glossy' ? 'on' : ''} onClick={() => setFinish('glossy')} type="button">Brillo</button>
            <button className={finish === 'matte' ? 'on' : ''} onClick={() => setFinish('matte')} type="button">Mate</button>
          </div>
          <button className="kc-flip-btn" onClick={() => setFlipped((f) => !f)} type="button">
            Girar ↻
          </button>
        </div>

        <p className="data kc-geo">
          {size === 'new' ? '32×46 mm' : '28×47 mm'} · {fit.toUpperCase()}
        </p>

        <div className="kc-picks">
          <span className="data kc-picks-label">Cambiar juego</span>
          <div className="kc-picks-scroll">
            {games.map((g) => (
              <button
                key={g.id}
                className={`kc-pick ${g.id === game.id ? 'on' : ''}`}
                onClick={() => onSelect(g)}
                type="button"
                title={g.title}
              >
                {g.front ? <img src={g.front} alt={g.title} loading="lazy" /> : <span />}
              </button>
            ))}
          </div>
        </div>
      </aside>

      <style>{`
        .kc {
          display: grid; grid-template-columns: 1fr 340px; gap: 40px;
          padding: 40px 48px; min-height: 100%; align-items: center;
          max-width: 1200px; margin: 0 auto;
        }
        .kc-stage {
          position: relative; display: flex; flex-direction: column;
          align-items: center; justify-content: center; min-height: 520px;
          perspective: 1400px;
        }
        .kc-ring {
          width: 54px; height: 54px; border-radius: 50%;
          border: 6px solid #c8ccd4; margin-bottom: -14px;
          box-shadow: inset 0 2px 4px rgba(0,0,0,.4), 0 2px 6px rgba(0,0,0,.5);
          background: radial-gradient(circle at 40% 35%, #eef1f5, #a7adb8);
        }
        .kc-clip {
          width: 26px; height: 26px; border-radius: 50%;
          border: 5px solid #b8bcc4; margin-bottom: -16px; z-index: 2;
          background: radial-gradient(circle at 40% 35%, #f2f4f7, #9aa0aa);
        }
        .kc-card {
          position: relative; width: 300px; aspect-ratio: 3/4;
          border: none; padding: 0; cursor: pointer; background: none;
          transform-style: preserve-3d; transition: transform .7s cubic-bezier(.22,1,.36,1);
        }
        .kc-card.flipped { transform: rotateY(180deg); }
        .kc-face {
          position: absolute; inset: 0; backface-visibility: hidden;
          border-radius: 16px; overflow: hidden;
          border: 2px solid rgba(255,255,255,.14);
        }
        .kc-card.glossy .kc-face {
          box-shadow: 0 30px 60px -20px rgba(0,0,0,.8), inset 0 2px 18px rgba(255,255,255,.25);
        }
        .kc-card.glossy .kc-front::after {
          content: ''; position: absolute; inset: 0;
          background: linear-gradient(120deg, rgba(255,255,255,.28) 0%, transparent 38%, transparent 70%, rgba(255,255,255,.12) 100%);
          pointer-events: none;
        }
        .kc-card.matte .kc-face {
          box-shadow: 0 30px 50px -24px rgba(0,0,0,.75);
        }
        .kc-front { transform: rotateY(0deg); }
        .kc-back { transform: rotateY(180deg); }
        .kc-face img { width: 100%; height: 100%; object-fit: cover; display: block; }
        .kc-miss { width: 100%; height: 100%; background: #16161a; }
        .kc-miss-text { display: flex; align-items: center; justify-content: center; }
        .kc-miss-text span { color: var(--muted); font-size: 12px; }
        .kc-hole {
          position: absolute; top: 12px; left: 50%; transform: translateX(-50%);
          width: 14px; height: 14px; border-radius: 50%; background: var(--bg);
          box-shadow: inset 0 0 0 2px rgba(255,255,255,.2);
          z-index: 3;
        }

        .kc-panel { align-self: center; }
        .kc-panel h2 { font-family: var(--font-ui); font-size: 26px; margin: 10px 0 6px; line-height: 1.15; }
        .kc-info { color: var(--muted); font-size: 12px; margin: 0 0 22px; }
        .kc-controls { display: flex; gap: 10px; align-items: center; margin-bottom: 12px; }
        .kc-geo { font-size: 11px; color: var(--muted); margin: 0 0 26px; letter-spacing: .04em; }
        .kc-seg { display: inline-flex; background: var(--bg-elev); border: 1px solid var(--line); border-radius: 8px; padding: 3px; }
        .kc-seg button {
          font-family: var(--font-ui); font-size: 12px; padding: 6px 14px;
          border: none; background: transparent; color: var(--muted);
          border-radius: 6px; cursor: pointer;
        }
        .kc-seg button.on { background: var(--fg); color: var(--bg); }
        .kc-flip-btn {
          font-family: var(--font-mono); font-size: 12px; color: var(--fg);
          background: transparent; border: 1px solid var(--line-strong);
          border-radius: 8px; padding: 8px 16px; cursor: pointer;
        }
        .kc-flip-btn:hover { border-color: var(--accent); color: var(--accent); }

        .kc-picks-label { font-size: 10px; color: var(--muted); text-transform: uppercase; letter-spacing: 1px; display: block; margin-bottom: 10px; }
        .kc-picks-scroll {
          display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px;
          max-height: 200px; overflow-y: auto; padding-right: 4px;
        }
        .kc-pick {
          aspect-ratio: 3/4; border-radius: 4px; overflow: hidden; padding: 0;
          border: 2px solid transparent; background: #111; cursor: pointer;
        }
        .kc-pick.on { border-color: var(--accent); }
        .kc-pick img { width: 100%; height: 100%; object-fit: cover; display: block; }
        .kc-empty { color: var(--muted); text-align: center; margin-top: 80px; }

        @media (max-width: 860px) {
          .kc { grid-template-columns: 1fr; gap: 24px; padding: 24px; }
          .kc-stage { min-height: 440px; }
          .kc-card { width: 240px; }
        }
      `}</style>
    </div>
  );
}
