import { defineCollection, z } from 'astro:content';
import { file } from 'astro/loaders';

/**
 * Content collection "games".
 *
 * Source of truth is src/data/games.json (shared with the Python scraper).
 * Zod validates every entry at build time — if a game is missing a required
 * field the build fails, so the manifest can never ship half-broken.
 *
 * The scraper writes runtime fields (status, cover hashes) back into the same
 * JSON, so this schema treats them as optional-but-typed.
 */
const categoryEnum = z.enum([
  'anime',
  'jrpg',
  'nostalgia',
  'western',
  'nintendo',
  'pc',
  'indie',
  'fanart',
  'movie',
]);

const gameSchema = z.object({
  id: z.string(),
  title: z.string(),
  franchise: z.string(),
  // "game" (por defecto) o "movie": las películas usan TMDB como fuente y no
  // pasan por la cadena de scrapers de juegos. Retrocompatible: las 131
  // entradas existentes no traen `kind` y caen al default.
  kind: z.enum(['game', 'movie']).default('game'),
  platform: z.enum([
    'PS1', 'PS2', 'PS3', 'PS4', 'PS5', 'PSP', 'VITA',
    'XBOX', 'XBOX360', 'XBOXONE',
    'GC', 'WII', 'WIIU', 'SWITCH',
    'NES', 'SNES', 'N64',
    'GBA', 'GBC', 'GB', 'NDS', 'N3DS',
    'DREAMCAST', 'SATURN', 'MEGADRIVE',
    'PC',
    'MOVIE',
  ]),
  year: z.number().int(),
  region: z.string().default('us'),
  category: categoryEnum,
  backExpected: z.enum(['yes', 'maybe', 'no']),
  search: z.array(z.string()).default([]),
  pick: z.boolean().default(true),
  note: z.string().optional(),
  // Runtime fields written by the Python scraper.
  status: z.enum(['pending', 'ok', 'partial', 'missing', 'fanart']).default('pending'),
  screenScraperId: z.number().optional(),
  cover: z
    .object({
      front: z.string().optional(),
      back: z.string().optional(),
      spine: z.string().optional(),
      source: z.string().optional(),
      sourceUrl: z.string().optional(),
      externalId: z.string().optional(),
      matchedTitle: z.string().optional(),
      fetchedAt: z.string().optional(),
    })
    .optional(),
});

export const collections = {
  games: defineCollection({
    loader: file('src/data/games.json', {
      // gamesData ships the array under `games`; lift it to the collection root.
      parser: (text) => JSON.parse(text).games,
    }),
    schema: gameSchema,
  }),
};

export type Game = z.infer<typeof gameSchema>;
