import { useMemo } from 'react';
import type { Facets, Filters } from './types';

interface Props {
  facets: Facets;
  filters: Filters;
  onChange: (f: Filters) => void;
  count: number;
  total: number;
}

const CATEGORY_LABEL: Record<string, string> = {
  anime: 'Anime',
  jrpg: 'JRPG',
  nostalgia: 'Nostalgia',
  western: 'AAA',
  nintendo: 'Nintendo',
  pc: 'PC',
  indie: 'Indie',
  fanart: 'Fan art',
};

export default function FilterBar({ facets, filters, onChange, count, total }: Props) {
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });

  const platforms = useMemo(() => facets.platforms, [facets.platforms]);

  return (
    <div className="fb">
      <div className="fb-row">
        <input
          className="fb-search data"
          type="search"
          placeholder="Buscar juego o franquicia…"
          value={filters.query}
          onChange={(e) => set({ query: e.target.value })}
        />
        <div className="fb-count data">
          <strong>{count}</strong> / {total}
        </div>
      </div>

      <div className="fb-row fb-chips">
        <Chip active={filters.platform === ''} onClick={() => set({ platform: '' })}>
          Todas
        </Chip>
        {platforms.map((p) => (
          <Chip key={p} active={filters.platform === p} onClick={() => set({ platform: p })}>
            {p}
          </Chip>
        ))}
      </div>

      <div className="fb-row fb-chips">
        <Chip active={filters.category === ''} onClick={() => set({ category: '' })}>
          Todo
        </Chip>
        {facets.categories.map((c) => (
          <Chip key={c} active={filters.category === c} onClick={() => set({ category: c })}>
            {CATEGORY_LABEL[c] ?? c}
          </Chip>
        ))}
        <span className="fb-sep" />
        <Chip
          active={filters.hasBackOnly}
          onClick={() => set({ hasBackOnly: !filters.hasBackOnly })}
          tone="accent"
        >
          Solo con contra
        </Chip>
      </div>

      <style>{`
        .fb { display: flex; flex-direction: column; gap: 12px; width: 100%; }
        .fb-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .fb-search {
          flex: 1; min-width: 220px;
          background: var(--bg-elev); border: 1px solid var(--line);
          border-radius: 10px; padding: 10px 14px; color: var(--fg);
          font-size: 13px; outline: none; transition: border-color .2s;
        }
        .fb-search:focus { border-color: var(--accent); }
        .fb-search::placeholder { color: var(--muted); }
        .fb-count { color: var(--muted); font-size: 12px; white-space: nowrap; }
        .fb-count strong { color: var(--fg); }
        .fb-chips { gap: 6px; }
        .fb-sep { width: 1px; height: 18px; background: var(--line-strong); margin: 0 4px; }
      `}</style>
    </div>
  );
}

function Chip({
  children,
  active,
  onClick,
  tone,
}: {
  children: React.ReactNode;
  active: boolean;
  onClick: () => void;
  tone?: 'accent';
}) {
  return (
    <button
      onClick={onClick}
      className={`chip ${active ? 'on' : ''} ${tone === 'accent' ? 'accent' : ''}`}
      type="button"
    >
      {children}
      <style>{`
        .chip {
          font-family: var(--font-mono);
          font-size: 11px; letter-spacing: .3px;
          padding: 6px 11px; border-radius: 999px;
          background: transparent; color: var(--muted);
          border: 1px solid var(--line); cursor: pointer;
          transition: all .16s ease; white-space: nowrap;
        }
        .chip:hover { color: var(--fg); border-color: var(--line-strong); }
        .chip.on { background: var(--fg); color: var(--bg); border-color: var(--fg); }
        .chip.accent.on { background: var(--accent); color: #fff; border-color: var(--accent); }
      `}</style>
    </button>
  );
}
