import { useState } from 'react';
import type { GameView } from './types';
import { PLATFORMS } from './AddGames';

interface Props {
  game: GameView;
  onClose: () => void;
  onSaved: (patch: Partial<GameView>) => void;
  onToast: (kind: 'ok' | 'err', msg: string) => void;
}

const CATEGORIES = ['anime', 'jrpg', 'nostalgia', 'western', 'nintendo', 'pc', 'indie', 'fanart'];

/** Edit a game's metadata (not the cover art — that's the Cover Fixer). */
export default function EditGame({ game, onClose, onSaved, onToast }: Props) {
  const [title, setTitle] = useState(game.title);
  const [franchise, setFranchise] = useState(game.franchise);
  const [platform, setPlatform] = useState(game.platform);
  const [year, setYear] = useState(String(game.year));
  const [category, setCategory] = useState(game.category);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!title.trim()) { onToast('err', 'El título no puede quedar vacío'); return; }
    setBusy(true);
    try {
      const r = await fetch('/api/games/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: game.id,
          title: title.trim(),
          franchise: franchise.trim(),
          platform,
          year: Number(year) || game.year,
          category,
        }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || 'no se pudo guardar');
      onSaved({ title: title.trim(), franchise: franchise.trim(), platform, year: Number(year) || game.year, category });
      onToast('ok', 'Juego actualizado');
    } catch (e: any) {
      onToast('err', String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="eg-root" role="dialog" aria-label="Editar juego">
      <div className="eg-panel">
        <header className="eg-head">
          <span className="eg-eyebrow">EDITAR JUEGO</span>
          <button type="button" className="eg-x" onClick={onClose} aria-label="Cerrar">✕</button>
        </header>
        <div className="eg-body">
          <label className="eg-field">
            <span>TÍTULO</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="eg-field">
            <span>FRANQUICIA</span>
            <input value={franchise} onChange={(e) => setFranchise(e.target.value)} />
          </label>
          <div className="eg-row">
            <label className="eg-field">
              <span>PLATAFORMA</span>
              <select value={platform} onChange={(e) => setPlatform(e.target.value)}>
                {PLATFORMS.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <label className="eg-field">
              <span>AÑO</span>
              <input value={year} onChange={(e) => setYear(e.target.value)} inputMode="numeric" />
            </label>
          </div>
          <label className="eg-field">
            <span>CATEGORÍA</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <button type="button" className="eg-submit" onClick={save} disabled={busy}>
            {busy ? 'GUARDANDO…' : 'GUARDAR CAMBIOS'}
          </button>
        </div>
      </div>

      <style>{`
        .eg-root {
          position: fixed; inset: 0; z-index: 600;
          display: flex; align-items: center; justify-content: center;
          background: rgba(0,0,0,0.72);
          font-family: var(--font-ui, 'Geist Pixel', ui-monospace, monospace);
          animation: eg-fade .16s ease-out;
        }
        @keyframes eg-fade { from { opacity: 0; } to { opacity: 1; } }
        .eg-panel {
          width: min(520px, 92vw); max-height: 88vh; display: flex; flex-direction: column;
          background: var(--background); color: var(--foreground);
          border: 1px solid var(--border);
        }
        .eg-head {
          display: flex; align-items: center; justify-content: space-between;
          padding: 14px 16px; border-bottom: 1px solid var(--border);
        }
        .eg-eyebrow { font-size: 11px; letter-spacing: .16em; color: rgba(255,255,255,0.6); }
        .eg-x { background: transparent; border: 1px solid var(--border); color: var(--foreground); width: 32px; height: 32px; cursor: pointer; transition: background .15s ease; }
        .eg-x:hover { background: var(--foreground); color: var(--background); }
        .eg-x:active { transform: scale(0.94); }
        .eg-body { padding: 16px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; }
        .eg-row { display: flex; gap: 12px; }
        .eg-field { display: flex; flex-direction: column; gap: 6px; flex: 1; }
        .eg-field > span { font-size: 10px; letter-spacing: .12em; color: rgba(255,255,255,0.5); }
        .eg-field input, .eg-field select {
          background: transparent; border: 1px solid var(--border); outline: none;
          color: var(--foreground); font-family: inherit; font-size: 12px;
          letter-spacing: .03em; padding: 9px 11px;
        }
        .eg-submit {
          margin-top: 4px; background: transparent; border: 1px solid var(--border);
          color: var(--foreground); font-family: inherit; font-size: 12px;
          letter-spacing: .07em; text-transform: uppercase; padding: 11px 16px; cursor: pointer;
          transition: background .15s ease, color .15s ease, transform .12s ease;
        }
        .eg-submit:hover:not(:disabled) { background: var(--foreground); color: var(--background); }
        .eg-submit:active:not(:disabled) { transform: scale(0.98); }
        .eg-submit:disabled { opacity: .4; cursor: not-allowed; }
      `}</style>
    </div>
  );
}
