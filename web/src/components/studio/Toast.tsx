import { useEffect } from 'react';

export type ToastKind = 'ok' | 'err';
export interface ToastState {
  id: number;
  kind: ToastKind;
  msg: string;
}

interface Props {
  toast: ToastState | null;
  onDone: () => void;
}

/** Minimal Nothing-style toast: flat, 1px border, auto-dismiss. */
export default function Toast({ toast, onDone }: Props) {
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(onDone, toast.kind === 'err' ? 4500 : 2600);
    return () => clearTimeout(t);
  }, [toast, onDone]);

  if (!toast) return null;

  return (
    <div className={`toast toast-${toast.kind}`} role="status" aria-live="polite">
      <span className="toast-mark">{toast.kind === 'ok' ? '✓' : '✕'}</span>
      <span className="toast-msg">{toast.msg}</span>
      <style>{`
        .toast {
          position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%);
          z-index: 900; display: flex; align-items: center; gap: 10px;
          max-width: min(560px, 90vw);
          background: var(--background); color: var(--foreground);
          border: 1px solid var(--border);
          padding: 11px 16px;
          font-family: var(--font-ui, 'Geist Pixel', ui-monospace, monospace);
          font-size: 12px; letter-spacing: .04em;
          animation: toast-in .18s ease-out;
        }
        @keyframes toast-in { from { opacity: 0; transform: translate(-50%, 8px); } to { opacity: 1; transform: translate(-50%, 0); } }
        .toast-mark { font-size: 13px; line-height: 1; }
        .toast-ok .toast-mark { color: #6ef08a; }
        .toast-err { border-color: #7a2a2a; }
        .toast-err .toast-mark { color: #ff8a8a; }
        .toast-msg { text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        @media (prefers-reduced-motion: reduce) {
          .toast { animation: none; }
        }
      `}</style>
    </div>
  );
}
