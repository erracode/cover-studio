# Cover Studio

Internal tool to pick, fetch, preview and print **1:1 keychain inserts** for game
box art and **movie posters**, aimed at selling at anime conventions in LatAm.

Supports two physical acrylic keychains (32×46 mm and 28×47 mm) and four print
modes: Normal (fill, minimal crop), Stretched (fill by deforming), Poster-clean
(fill, no cut marks), and Full-art (uncropped, on white).

## Stack

- **web/** — Astro 5 + React 19 + TypeScript. Static catalog + one interactive
  island (`client:only="react"`) hosting the three viewer modes.
- **scraper/** — Python 3.13. Multi-source box art fetcher with a fallback chain.
- **web/src/data/games.json** — the master manifest, shared source of truth
  between scraper (writes cover fields) and web (validates via Zod, renders).

## Why Astro

The three views (`BookCarousel3D`, `PhantomGallery`, `Lanyard`) are independent
interactive islands that all touch `window` / RAF / WebGL. Astro ships the
catalog as static HTML with zero JS, and mounts the viewers as a single
`client:only` React island that shares state internally (FilterBar → views).
`client:only` is mandatory — those components crash under SSR.

## Sources (fallback chain)

Games (`kind: game`, default):
1. **ScreenScraper** (primary) — API. `box-2D` front, `box-2D-back` back,
   `box-2D-side` spine. Needs `devid/devpassword` + user account.
2. **TheGamesDB** — API with free key. Back art when ScreenScraper lacks it.
3. **SteamGridDB** — API with free key. Clean vertical art (front only).
4. **LaunchBox GamesDB** — HTML scrape, tertiary.
5. **The Cover Project** — HTML scrape, full wraparound covers.

Movies (`kind: movie`):
- **TMDB** (The Movie DB) — API with free key. 2:3 posters (ratio ~0.667, which
  fits the new 32×46 keychain almost exactly). Set `TMDB_API_KEY` in `.env`.

Games flagged `category: fanart` (Genshin, LoL, Fortnite, CS:GO, Valorant) have
no official box — they need fan art and are excluded from the official-box flow.

## Setup

```bash
# scraper
cp .env.example .env      # fill ScreenScraper + TheGamesDB + SteamGridDB + TMDB keys
cd scraper && pip install -r requirements.txt

# web
cd web && npm install     # uses .npmrc -> public npm registry
npm run dev
```

## Manifest rules

- One entry per **franchise** (no repeats). `pick: true` = in the shortlist.
- `pick: false` = alternate kept for swaps (e.g. FF X vs FF VII Remake).
- `platformId` map lives in the JSON header → scraper doesn't guess consoles.
- `status` and `cover.*` are runtime fields the scraper fills in.

## Phases

- **Fase 0 — Scaffold** ✅ structure, manifest, loader, Zod schema, build green.
- **Fase 1 — Scraper** ✅ `sources/` chain (ScreenScraper · TheGamesDB ·
  SteamGridDB · LaunchBox · CoverProject), `normalize.py` (contain onto 750×938
  white), `pipeline.py` (resolve → download → normalize), offline placeholder.
- **Fase 2 — Studio** ✅ single React island (`client:only`). Shelf view
  (3D book spread), Wall view (infinite gallery), FilterBar, ViewSwitcher.
  Per-game static pages at `/game/<slug>`.
- **Fase 3 — Keychain + Print** ✅ KeychainView (CSS 3D acrylic flip),
  `print-sheets.mjs` (1:1 300 DPI PDF sheets, dev-only `/api/print`).
- **Fase 4 — Multi-source** ✅ sources behind one `Source` protocol.
- **Fase 5 — Curate + Movies + Bulk** ✅ SteamGridDB art curation in the Cover
  Fixer (real-window preview), TMDB movie support (`kind: movie`), multi-file
  bulk upload (`/api/cover/bulk-upload`), 2 keychain sizes × 4 print modes from
  a single IMPRIMIR dropdown.

## Run

```bash
cd web && npm run dev      # http://localhost:4321
cd web && npm run build    # static site + 89 game pages
cd scraper && python pipeline.py --placeholders   # regenerate offline art
```

## Fonts

- **Allo** (`allo-font`) → UI text.
- **Geist Pixel** + **Geist Mono** → wordmark / data (self-hosted in `public/fonts`).
