export type ViewMode = 'shelf' | 'wall' | 'keychain' | 'print';

export interface GameView {
  id: string;
  /** 'game' (default) or 'movie' — movies search TMDB instead of SteamGridDB. */
  kind?: 'game' | 'movie';
  title: string;
  franchise: string;
  platform: string;
  year: number;
  category: string;
  region: string;
  backExpected: 'yes' | 'maybe' | 'no';
  status: string;
  hasFront: boolean;
  hasBack: boolean;
  front?: string;
  back?: string;
  spine?: string;
  source?: string;
}

export interface Facets {
  platforms: string[];
  categories: string[];
  franchises: string[];
}

export interface Filters {
  platform: string; // '' = all
  category: string; // '' = all
  hasBackOnly: boolean;
  query: string;
}

export const EMPTY_FILTERS: Filters = {
  platform: '',
  category: '',
  hasBackOnly: false,
  query: '',
};

export function applyFilters(games: GameView[], f: Filters): GameView[] {
  const q = f.query.trim().toLowerCase();
  return games.filter((g) => {
    if (f.platform && g.platform !== f.platform) return false;
    if (f.category && g.category !== f.category) return false;
    if (f.hasBackOnly && !g.hasBack) return false;
    if (q && !`${g.title} ${g.franchise}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

/** Stable pastel color per franchise for spines / fallbacks. */
export function colorFor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) & 0xffffffff;
  const hue = Math.abs(h) % 360;
  return `hsl(${hue} 55% 52%)`;
}
