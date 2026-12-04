"""Pipeline orchestrator — resolve → download → normalize → report.

Usage
-----
  python pipeline.py                 # uses real sources if creds exist, else placeholders
  python pipeline.py --placeholders  # force placeholder art (offline, no network)
  python pipeline.py --only gta-san-andreas,elden-ring
  python pipeline.py --report        # print report.csv summary only

Design
------
- Reads the shared manifest at web/src/data/games.json (single source of truth).
- For each `pick: true` game: tries the source chain, keeps the first result that
  has a front (and prefers one that also has a back).
- Writes covers to web/public/covers/<id>/front.jpg + back.jpg.
- Writes runtime fields back into games.json (status, cover, source).
- Emits scraper/report.csv for a quick health scan.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import time
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "web" / "src" / "data" / "games.json"
COVERS = ROOT / "web" / "public" / "covers"
REPORT = Path(__file__).resolve().parent / "report.csv"

sys.path.insert(0, str(Path(__file__).resolve().parent))

import requests  # noqa: E402

from normalize import normalize_from_url  # noqa: E402
from placeholder import make_placeholder  # noqa: E402
from sources.base import GameQuery  # noqa: E402
from sources.screenscraper import ScreenScraper  # noqa: E402
from sources.thegamesdb import TheGamesDB  # noqa: E402
from sources.steamgriddb import SteamGridDB  # noqa: E402
from sources.launchbox import LaunchBox  # noqa: E402
from sources.coverproject import CoverProject  # noqa: E402
from sources.tmdb import TMDb  # noqa: E402


def load_manifest() -> dict:
    with open(MANIFEST, encoding="utf-8") as f:
        return json.load(f)


def save_manifest(data: dict) -> None:
    data["updatedAt"] = time.strftime("%Y-%m-%d")
    with open(MANIFEST, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")


def build_chain() -> list:
    """Ordered sources. Disabled ones (no creds) self-report via configured().

    Order rationale: ScreenScraper first (front+back+region), then TheGamesDB
    (front+back), then SteamGridDB (front-only, high-quality replacements),
    then the brittle HTML scrapers as last resorts.
    """
    return [ScreenScraper(), TheGamesDB(), SteamGridDB(), LaunchBox(), CoverProject()]


def build_movie_chain() -> list:
    """Cadena para películas: solo TMDB (los scrapers de juegos no aplican)."""
    return [TMDb()]


def resolve_and_fetch(game: dict, chain: list, session: requests.Session,
                      region: str, delay: float) -> dict:
    """Try the chain; return a result dict with what we managed to get."""
    if game.get("category") == "fanart":
        return {"status": "fanart", "source": None, "front": None, "back": None}

    q = GameQuery(
        id=game["id"],
        title=game["title"],
        platform=game["platform"],
        year=game["year"],
        region=game.get("region", region),
        search=tuple(game.get("search", [])),
    )
    best: dict = {"status": "missing", "source": None, "front": None, "back": None}

    for src in chain:
        if not getattr(src, "configured", lambda: False)():
            continue
        cand = src.search(q)
        if not cand:
            continue
        art = src.art(cand, q.region)
        time.sleep(delay)
        if not art or not art.front:
            continue
        candidate = {
            "status": "ok" if art.back else "partial",
            "source": src.name,
            "front": art.front,
            "back": art.back,
            "external_id": cand.external_id,
            "url": art.front,
            "candidate_title": cand.title,
        }
        # Never downgrade: keep the first front-only hit unless a later source
        # upgrades it to front+back. (SGDB is front-only and precedes the
        # brittle HTML scrapers, so a good grid must not be overwritten.)
        if best["front"] is None or (art.back and best["back"] is None):
            best = candidate
        if best["back"]:
            break  # got front+back, no need to try weaker sources
    return best


def process(game: dict, chain: list, session: requests.Session,
            args) -> dict:
    out_dir = COVERS / game["id"]

    if args.placeholders:
        info = make_placeholder(game["id"], game["title"], game["platform"], out_dir)
        return {"status": "ok", "source": "placeholder",
                "front": f"covers/{game['id']}/{info['front']}",
                "back": f"covers/{game['id']}/{info['back']}",
                "regional": game.get("region", args.region)}

    res = resolve_and_fetch(game, chain, session, args.region, args.delay)

    if res["status"] in ("missing", "fanart") or not res["front"]:
        # Fallback to placeholders so the web app is never empty.
        info = make_placeholder(game["id"], game["title"], game["platform"], out_dir)
        real_status = "fanart" if game.get("category") == "fanart" else "missing"
        return {"status": real_status, "source": "placeholder",
                "front": f"covers/{game['id']}/{info['front']}",
                "back": f"covers/{game['id']}/{info['back']}"}

    front_rel = f"covers/{game['id']}/front.jpg"
    back_rel = f"covers/{game['id']}/back.jpg"
    front_ok = normalize_from_url(res["front"], COVERS / game["id"] / "front.jpg", session)
    back_ok = bool(res["back"]) and normalize_from_url(
        res["back"], COVERS / game["id"] / "back.jpg", session)

    if not front_ok:
        info = make_placeholder(game["id"], game["title"], game["platform"], out_dir)
        return {"status": "missing", "source": "placeholder",
                "front": f"covers/{game['id']}/{info['front']}",
                "back": f"covers/{game['id']}/{info['back']}"}

    return {
        "status": "ok" if back_ok else "partial",
        "source": res["source"],
        "front": front_rel,
        "back": back_rel if back_ok else None,
        "external_id": res.get("external_id"),
        "source_url": res.get("url"),
        "matched_title": res.get("candidate_title"),
    }


def main() -> int:
    # Windows consoles default to cp1252 and choke on unicode badges.
    try:
        sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
    except Exception:
        pass
    load_dotenv(ROOT / ".env")
    ap = argparse.ArgumentParser(description="Cover Studio scraper")
    ap.add_argument("--placeholders", action="store_true",
                    help="force placeholder art (offline)")
    ap.add_argument("--only", default="", help="comma-separated game ids")
    ap.add_argument("--region", default=os.getenv("DEFAULT_REGION", "us"))
    ap.add_argument("--delay", type=float, default=float(os.getenv("REQUEST_DELAY", "1.2")))
    ap.add_argument("--include-alternates", action="store_true",
                    help="also process pick:false games")
    args = ap.parse_args()

    data = load_manifest()
    only = {s.strip() for s in args.only.split(",") if s.strip()}
    chain = build_chain()
    movie_chain = build_movie_chain()
    session = requests.Session()
    session.headers["User-Agent"] = "cover-studio/0.1"

    if not args.placeholders:
        # Credenciales vivas de cualquiera de las dos cadenas (juegos o pelis).
        live = [s.name for s in chain if getattr(s, "configured", lambda: False)()]
        live_movies = [s.name for s in movie_chain if getattr(s, "configured", lambda: False)()]
        if not live and not live_movies:
            print("· No source credentials found — using placeholders.")
            print("  (Set SS_DEVID/SS_DEVPASSWORD / TMDB_API_KEY in .env to fetch real art.)")
            args.placeholders = True
        else:
            parts = []
            if live:
                parts.append(f"juegos: {', '.join(live)}")
            if live_movies:
                parts.append(f"pelis: {', '.join(live_movies)}")
            print(f"· Live sources → {' | '.join(parts)}")

    rows = []
    processed = 0
    for game in data["games"]:
        if not game.get("pick") and not args.include_alternates:
            continue
        if only and game["id"] not in only:
            continue

        # Las películas usan SOLO TMDB; los juegos, la cadena de siempre.
        active_chain = movie_chain if game.get("kind") == "movie" else chain
        result = process(game, active_chain, session, args)
        game["status"] = result["status"]
        # Drop None values so the JSON omits keys the Zod schema treats as
        # optional (a literal `back: null` fails `z.string().optional()`).
        cover = {
            "front": result.get("front"),
            "back": result.get("back"),
            "source": result.get("source"),
            "sourceUrl": result.get("source_url"),
            "externalId": result.get("external_id"),
            "matchedTitle": result.get("matched_title"),
            "fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
        }
        game["cover"] = {k: v for k, v in cover.items() if v is not None}
        processed += 1
        rows.append({
            "id": game["id"],
            "title": game["title"],
            "platform": game["platform"],
            "category": game.get("category"),
            "status": result["status"],
            "source": result.get("source"),
            "has_front": bool(result.get("front")),
            "has_back": bool(result.get("back")),
        })
        badge = {"ok": "OK", "partial": "~", "missing": "XX", "fanart": "*"}.get(
            result["status"], "?")
        print(f"  {badge} {game['id']:<28} {result['status']:<8} {result.get('source')}")

    save_manifest(data)

    REPORT.parent.mkdir(parents=True, exist_ok=True)
    with open(REPORT, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()) if rows else
                           ["id", "title", "platform", "category", "status",
                            "source", "has_front", "has_back"])
        w.writeheader()
        w.writerows(rows)

    ok = sum(1 for r in rows if r["status"] == "ok")
    partial = sum(1 for r in rows if r["status"] == "partial")
    missing = sum(1 for r in rows if r["status"] == "missing")
    fanart = sum(1 for r in rows if r["status"] == "fanart")
    print(f"\n· {processed} processed → ok:{ok} partial:{partial} "
          f"missing:{missing} fanart:{fanart}")
    print(f"· manifest: {MANIFEST}")
    print(f"· report:   {REPORT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
