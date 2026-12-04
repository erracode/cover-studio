import { getCollection } from 'astro:content';

/**
 * Single entry point for the interactive Studio + static pages.
 * Returns only games marked `pick: true` by default (the curated shortlist),
 * already mapped to the lightweight shape the React views consume.
 */
export interface GameView {
  id: string;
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

export async function getGames(opts: { includeAlternates?: boolean } = {}): Promise<GameView[]> {
  const all = await getCollection('games');
  const picked = opts.includeAlternates ? all : all.filter((g) => g.data.pick);

  return picked.map((g) => {
    const d = g.data;
    const cover = d.cover ?? {};
    return {
      id: d.id,
      kind: d.kind,
      title: d.title,
      franchise: d.franchise,
      platform: d.platform,
      year: d.year,
      category: d.category,
      region: d.region,
      backExpected: d.backExpected,
      status: d.status,
      hasFront: Boolean(cover.front),
      hasBack: Boolean(cover.back),
      front: cover.front,
      back: cover.back,
      spine: cover.spine,
      source: cover.source,
    };
  });
}

/** Distinct values for the FilterBar, derived from the data (never hardcoded). */
export function deriveFacets(games: GameView[]) {
  const uniq = <T,>(arr: T[]) => Array.from(new Set(arr));
  return {
    platforms: uniq(games.map((g) => g.platform)).sort(),
    categories: uniq(games.map((g) => g.category)).sort(),
    franchises: uniq(games.map((g) => g.franchise)).sort(),
  };
}
