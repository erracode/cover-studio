import { useRef } from 'react';

type Item = {
  title: string;
  src: string;
  year: number;
  desc: string;
  id?: string;
  hasBack?: boolean;
};

/**
 * CoverGrid — flat, simple alternative to PhantomGallery.
 * Each tile has an explicit "VER" button (opens the cover) and a
 * "SELECCIONAR / QUITAR" toggle for the print selection.
 * No 3D, no RAF, no inertia. Full scrollable grid.
 */
export default function CoverGrid({
  items,
  onSelect,
  selectedIds,
  onToggleSelect,
}: {
  items: Item[];
  onSelect?: (item: Item) => void;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
}) {
  const onSelectRef = useRef(onSelect); onSelectRef.current = onSelect;
  const selRef = useRef(selectedIds); selRef.current = selectedIds;
  const toggleRef = useRef(onToggleSelect); toggleRef.current = onToggleSelect;

  return (
    <div className="cg-scroll">
      <div className="cg-grid">
        {items.map((item, i) => {
          const isSel = !!(item.id && selectedIds?.has(item.id));
          return (
            <div
              key={`${item.src}-${i}`}
              className={`cg-cell${isSel ? ' is-selected' : ''}`}
            >
              <button
                type="button"
                className="cg-thumb-btn"
                onClick={() => onSelectRef.current?.(item)}
                aria-label={`Ver ${item.title}`}
              >
                <div
                  className="cg-thumb"
                  style={{ backgroundImage: `url(${item.src})` }}
                />
              </button>

              {item.hasBack && (
                <span className="cg-back-badge" title="Tiene reverso — se imprime frente + reverso">
                  ↔ REVERSO
                </span>
              )}

              <div className="cg-meta">
                <span className="cg-title">{item.title}</span>
                <span className="cg-year">{item.year}</span>
              </div>

              <div className="cg-actions">
                <button
                  type="button"
                  className="cg-btn cg-btn-view"
                  onClick={() => onSelectRef.current?.(item)}
                >
                  VER
                </button>
                {item.id && (
                  <button
                    type="button"
                    className={`cg-btn cg-btn-sel${isSel ? ' on' : ''}`}
                    onClick={() => toggleRef.current?.(item.id!)}
                    aria-pressed={isSel}
                  >
                    {isSel ? 'QUITAR' : 'SELECCIONAR'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <style>{`
        .cg-scroll {
          position: fixed; inset: 0; z-index: 1;
          overflow-y: auto; overflow-x: hidden;
          background: #000;
          padding: 84px 24px 48px;
        }
        .cg-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
          gap: 14px;
          max-width: 1400px; margin: 0 auto;
        }
        .cg-cell {
          display: flex; flex-direction: column;
          background: rgba(0,0,0,0.1);
          border: 1px solid transparent;
          padding: 8px;
          position: relative;
          transition: background-color .2s ease, border-color .2s ease;
        }
        .cg-cell:hover { background: rgba(255,255,255,0.05); }
        .cg-cell.is-selected { border-color: rgba(255,255,255,0.85); }

        .cg-thumb-btn {
          display: block; width: 100%;
          background: none; border: 0; padding: 0; margin: 0;
          cursor: pointer;
        }
        .cg-thumb {
          width: 100%;
          aspect-ratio: 750 / 938;
          background-size: contain;
          background-repeat: no-repeat;
          background-position: center;
          background-color: rgba(0,0,0,0.55);
        }

        .cg-meta {
          display: flex; justify-content: space-between; align-items: center;
          color: #808080;
          font-family: 'JetBrains Mono', ui-monospace, monospace;
          font-size: 11px;
          margin-top: 8px; gap: 8px;
        }
        .cg-title { font-weight: 700; text-transform: uppercase; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .cg-year { flex: 0 0 auto; }

        .cg-actions {
          display: flex; gap: 6px; margin-top: 8px;
        }
        .cg-btn {
          flex: 1 1 0;
          background: transparent;
          border: 1px solid rgba(255,255,255,0.2);
          color: #cfcfcf;
          font-family: 'Geist Pixel', ui-monospace, monospace;
          font-size: 10px; letter-spacing: .06em; text-transform: uppercase;
          padding: 7px 4px; cursor: pointer;
          transition: background .15s ease, color .15s ease, border-color .15s ease;
          white-space: nowrap;
        }
        .cg-btn:hover { border-color: #fff; color: #fff; }
        .cg-btn-sel { flex: 1.4 1 0; }
        .cg-btn-sel.on {
          background: #fff; color: #000; border-color: #fff;
        }

        .cg-back-badge {
          position: absolute;
          bottom: 68px; right: 16px;
          display: inline-flex; align-items: center; gap: 3px;
          background: rgba(0,0,0,0.7);
          border: 1px solid rgba(255,255,255,0.5);
          color: #fff;
          font-family: 'Geist Pixel', ui-monospace, monospace;
          font-size: 9px; letter-spacing: .05em; text-transform: uppercase;
          padding: 3px 5px; line-height: 1;
          pointer-events: none;
          z-index: 2;
        }
      `}</style>
    </div>
  );
}
