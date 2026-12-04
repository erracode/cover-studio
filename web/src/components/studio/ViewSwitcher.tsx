import type { ViewMode } from './types';

interface Props {
  mode: ViewMode;
  onChange: (m: ViewMode) => void;
}

const VIEWS: { id: ViewMode; label: string; hint: string }[] = [
  { id: 'shelf', label: 'Estante', hint: 'Carátulas como libros' },
  { id: 'wall', label: 'Muro', hint: 'Grilla infinita' },
  { id: 'keychain', label: 'Llavero', hint: 'Mock físico' },
  { id: 'print', label: 'Impresión', hint: 'Hoja de corte' },
];

export default function ViewSwitcher({ mode, onChange }: Props) {
  return (
    <div className="vs" role="tablist">
      {VIEWS.map((v) => (
        <button
          key={v.id}
          role="tab"
          aria-selected={mode === v.id}
          className={`vs-tab ${mode === v.id ? 'on' : ''}`}
          onClick={() => onChange(v.id)}
          type="button"
          title={v.hint}
        >
          {v.label}
        </button>
      ))}
      <style>{`
        .vs {
          display: inline-flex; gap: 2px; padding: 3px;
          background: var(--bg-elev); border: 1px solid var(--line);
          border-radius: 10px;
        }
        .vs-tab {
          font-family: var(--font-ui); font-size: 13px; font-weight: 500;
          padding: 7px 16px; border-radius: 7px; border: none; cursor: pointer;
          background: transparent; color: var(--muted); transition: all .16s ease;
        }
        .vs-tab:hover { color: var(--fg); }
        .vs-tab.on { background: var(--fg); color: var(--bg); }
      `}</style>
    </div>
  );
}
