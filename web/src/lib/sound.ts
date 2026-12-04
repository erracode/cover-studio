import { bind, play, setEnabled, setVolume, type SoundName } from 'cuelume';

/**
 * Interfaz sonora — mismo sistema que portfolio-v3 (`cuelume`): 17 cues
 * sintetizados con Web Audio, sin archivos. Aquí solo exponemos un helper
 * con nombres semánticos para las acciones del Cover Studio.
 *
 * Patrón idéntico al portfolio:
 *   - `bindSound()` una vez al montar → cablea los `data-cuelume-*`.
 *   - `sfx.play(name)` imperativo para click / abrir / listo / página.
 */

const MUTE_KEY = 'cover-studio:muted';

export function bindSound(): () => void {
  // Aplica la preferencia persistida antes de cablear.
  try {
    const muted = localStorage.getItem(MUTE_KEY) === '1';
    setEnabled(!muted);
    setVolume(1);
  } catch {
    /* storage bloqueado: seguimos con defaults (enabled, vol 1) */
  }
  bind();
  // bind() es idempotente y observa el DOM; no necesita cleanup real,
  // pero devolvemos una fn para simetría con useEffect.
  return () => {};
}

export function setMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    /* ignore */
  }
  setEnabled(!muted);
}

export function isMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export const sfx = {
  /** Botón genérico (switcher, nav). */
  tap: () => play('tap'),
  /** Cambio de modo / tab. */
  toggle: () => play('toggle'),
  /** Abrir un juego (caja PS2). */
  open: () => play('open'),
  /** Cerrar / volver. */
  close: () => play('close'),
  /** Hover sobre un tile de la galería. */
  select: () => play('select'),
  /** Cambio de "página" / vista completa. */
  navigate: () => play('navigate'),
  /** Contenido listo (arte cargado, focus abierto). */
  ready: () => play('ready'),
  /** Acción confirmada. */
  success: () => play('success'),
  /** Raw para casos puntuales. */
  raw: (name: SoundName) => play(name),
};
