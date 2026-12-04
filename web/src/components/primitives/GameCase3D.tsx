import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

/**
 * GameCase3D — una caja de juego estilo PS2/DVD en CSS 3D.
 *
 * Se arrastra para rotar (rotateY / rotateX), doble-click o botón para voltear
 * y ver el reverso. Flota suavemente en reposo. Frente = carátula; reverso =
 * contra-carátula si existe, o un panel generado con los datos del juego.
 *
 * Las carátulas reales (750x938) YA traen impreso el header "PlayStation 2",
 * la banda, el logo de rating, etc. Por eso NO dibujamos chrome encima: el
 * arte va limpio, tal cual, como una funda de DVD. La caja sólo aporta el
 * cuerpo físico (canto, lomo, grosor, brillo sutil).
 */

export interface GameCase3DProps {
  front?: string;
  back?: string;
  title: string;
  franchise?: string;
  platform?: string;
  year?: number;
  category?: string;
  accent?: string;
  onKeychain?: () => void;
}

const W = 320; // ancho de la carátula (px)
const H = 400; // alto — ratio 0.80, igual que las carátulas (750x938) para no recortar
const D = 24;  // "grosor" exagerado para que se lea en 3D

export default function GameCase3D({
  front,
  back,
  title,
  franchise,
  platform,
  year,
  category,
  accent = '#ff5588',
  onKeychain,
}: GameCase3DProps) {
  const [rotY, setRotY] = useState(-18);
  const [rotX, setRotX] = useState(7);
  const [flipped, setFlipped] = useState(false);
  const drag = useRef({ active: false, x: 0, y: 0, ry: 0, rx: 0, moved: false });

  // Al cambiar de juego, volvemos a una pose de reposo y al frente.
  useEffect(() => {
    setFlipped(false);
    setRotY(-18);
    setRotX(7);
  }, [title]);

  const onPointerDown = (e: React.PointerEvent) => {
    // Don't hijack the pointer when clicking the control buttons — capturing
    // it here swallows the button's `click` (same class of bug as the gallery
    // checkbox). Let controls handle their own clicks.
    if ((e.target as HTMLElement)?.closest?.('.gc-controls')) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = { active: true, x: e.clientX, y: e.clientY, ry: rotY, rx: rotX, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d.active) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
    setRotY(d.ry + dx * 0.5);
    setRotX(Math.max(-40, Math.min(40, d.rx - dy * 0.4)));
  };
  const onPointerUp = () => { drag.current.active = false; };

  // Flip confiable: lo dispara el botón y el doble-click. El drag NO lo
  // dispara (eso era lo que dejaba el reverso "sin efecto" a veces).
  const toggleFlip = () => setFlipped((f) => !f);

  const shownRotY = flipped ? rotY + 180 : rotY;
  const hasBack = Boolean(back);

  return (
    <div
      className="gc-stage"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerUp}
    >
      <div className="gc-float">
        <div
          className="gc-case"
          style={{ transform: `rotateX(${rotX}deg) rotateY(${shownRotY}deg)` }}
          onDoubleClick={toggleFlip}
        >
          {/* FRENTE — carátula limpia (el arte ya trae el chrome PS2) */}
          <div className="gc-face gc-front" style={{ transform: `translateZ(${D / 2}px)`, width: W, height: H }}>
            {front ? (
              <img src={front} alt={title} draggable={false} className="gc-cover" />
            ) : (
              <div className="gc-cover gc-cover--empty" style={{ background: accent }}>{title}</div>
            )}
            <div className="gc-gloss" />
          </div>

          {/* REVERSO — contra-carátula real o panel generado */}
          <div className="gc-face gc-back" style={{ transform: `rotateY(180deg) translateZ(${D / 2}px)`, width: W, height: H }}>
            {hasBack ? (
              <img src={back} alt={`${title} (reverso)`} draggable={false} className="gc-cover" />
            ) : (
              <div className="gc-genback">
                <div className="gc-genback-top" style={{ color: accent }}>{franchise ?? title}</div>
                <div className="gc-genback-title">{title}</div>
                <div className="gc-genback-meta">
                  {platform && <span>{platform}</span>}
                  {year && <span>{year}</span>}
                  {category && <span>{category}</span>}
                </div>
                <div className="gc-genback-lines">
                  <i /><i /><i /><i /><i />
                </div>
                <div className="gc-genback-foot">COVER·STUDIO · ACRYLIC KEYCHAIN</div>
              </div>
            )}
            <div className="gc-gloss" />
          </div>

          {/* LOMO (izquierda) */}
          <div className="gc-edge gc-spine" style={{ width: D, height: H, transform: `rotateY(-90deg) translateZ(${D / 2}px)` }}>
            <span className="gc-spine-text">{franchise ?? title}</span>
          </div>
          {/* Canto derecho */}
          <div className="gc-edge gc-edge-r" style={{ width: D, height: H, transform: `rotateY(90deg) translateZ(${W - D / 2}px)` }} />
          {/* Cantos sup/inf */}
          <div className="gc-edge gc-edge-t" style={{ width: W, height: D, transform: `rotateX(90deg) translateZ(${D / 2}px)` }} />
          <div className="gc-edge gc-edge-b" style={{ width: W, height: D, transform: `rotateX(-90deg) translateZ(${H - D / 2}px)` }} />
        </div>
      </div>

      {/* Controles debajo de la caja */}
      <div className="gc-controls">
        <Button variant="ghost" onClick={toggleFlip}>
          {flipped ? 'Frente' : 'Reverso'}
        </Button>
        {onKeychain && (
          <Button variant="ghost" onClick={onKeychain}>
            Ver como llavero ›
          </Button>
        )}
      </div>

      <p className="gc-hint">Arrastrá para rotar · doble-click para voltear</p>

      <style>{`
        .gc-stage {
          position: relative; width: 100%; height: 100%;
          display: flex; flex-direction: column; align-items: center; justify-content: center;
          perspective: 1600px; overflow: hidden; cursor: grab; user-select: none;
          touch-action: none;
        }
        .gc-stage:active { cursor: grabbing; }
        .gc-float {
          transform-style: preserve-3d;
          animation: gc-float 6s ease-in-out infinite;
        }
        @keyframes gc-float {
          0%, 100% { transform: translateY(0); }
          50%      { transform: translateY(-10px); }
        }
        .gc-case {
          position: relative; width: ${W}px; height: ${H}px;
          transform-style: preserve-3d;
          transition: transform 0.55s cubic-bezier(0.22, 1, 0.36, 1);
          will-change: transform;
        }
        .gc-face {
          position: absolute; top: 0; left: 0;
          backface-visibility: hidden;
          overflow: hidden;
          border-radius: 3px;
        }
        .gc-front, .gc-back {
          background: #0d0d10;
          box-shadow: inset 0 0 0 1px rgba(255,255,255,0.08);
        }
        /* object-fit: cover = la carátula llena toda la cara sin franjas negras.
           Las imágenes ya son 0.80, igual que la caja, así que no se deforma. */
        .gc-cover { width: 100%; height: 100%; object-fit: cover; display: block; background: #0d0d10; }
        .gc-cover--empty {
          display: flex; align-items: center; justify-content: center; text-align: center;
          padding: 24px; font-family: var(--font-ui, sans-serif); font-size: 20px;
          color: #fff; line-height: 1.4;
        }
        .gc-gloss {
          position: absolute; inset: 0; pointer-events: none;
          background: linear-gradient(115deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0) 26%, rgba(255,255,255,0) 72%, rgba(0,0,0,0.16) 100%);
        }
        .gc-edge {
          position: absolute; top: 0; left: 0;
          background: #16161b;
          backface-visibility: hidden;
        }
        .gc-spine {
          transform-origin: left center;
          background: linear-gradient(90deg, #0a0a0d, #22222a);
          display: flex; align-items: center; justify-content: center;
          box-shadow: inset -2px 0 6px rgba(0,0,0,0.6);
        }
        .gc-spine-text {
          writing-mode: vertical-rl; transform: rotate(180deg);
          font-family: var(--font-ui, sans-serif); font-size: 11px; letter-spacing: 2px;
          text-transform: uppercase; color: rgba(255,255,255,0.7); white-space: nowrap;
          max-height: 92%; overflow: hidden; text-overflow: ellipsis;
        }
        .gc-edge-r { background: #101015; }
        .gc-edge-t, .gc-edge-b { background: #1a1a20; }

        .gc-genback {
          width: 100%; height: 100%; box-sizing: border-box;
          padding: 28px 24px; background: #0e0e12;
          display: flex; flex-direction: column; gap: 12px; color: #eee;
        }
        .gc-genback-top { font-family: var(--font-ui, sans-serif); font-size: 12px; letter-spacing: 2px; text-transform: uppercase; }
        .gc-genback-title { font-family: var(--font-ui, sans-serif); font-weight: 700; font-size: 24px; line-height: 1.15; }
        .gc-genback-meta { display: flex; gap: 10px; flex-wrap: wrap; font-family: var(--font-mono, monospace); font-size: 11px; color: #99a; }
        .gc-genback-meta span { border: 1px solid rgba(255,255,255,0.14); border-radius: 999px; padding: 2px 9px; }
        .gc-genback-lines { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
        .gc-genback-lines i { height: 7px; border-radius: 3px; background: rgba(255,255,255,0.08); }
        .gc-genback-lines i:nth-child(2) { width: 88%; }
        .gc-genback-lines i:nth-child(3) { width: 94%; }
        .gc-genback-lines i:nth-child(4) { width: 76%; }
        .gc-genback-lines i:nth-child(5) { width: 60%; }
        .gc-genback-foot { margin-top: auto; font-family: var(--font-mono, monospace); font-size: 9px; letter-spacing: 1.5px; color: #667; }

        .gc-controls { display: flex; gap: 12px; margin-top: 36px; z-index: 2; }
        .gc-hint { margin-top: 14px; font-family: var(--font-mono, monospace); font-size: 11px; color: rgba(255,255,255,0.35); }

        @media (max-width: 560px) {
          .gc-case { transform: scale(0.82); }
          .gc-controls { margin-top: 8px; }
        }
      `}</style>
    </div>
  );
}
