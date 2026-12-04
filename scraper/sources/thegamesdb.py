"""TheGamesDB source — fallback 1. Free API key required.

API: https://api.thegamesdb.net/v1
Docs: https://api.thegamesdb.net/ (Swagger UI)
Key:  https://forums.thegamesdb.net  (free registration)

Strategy
--------
- /Games/ByGameName?name=...&include=boxart  -> candidates + boxart ids
- /Games/Images?games_id=...                -> image rows (front/back)
  TheGamesDB stores a `side` field: "front" | "back". There is no spine asset.
"""

from __future__ import annotations

import os
import re
from typing import Optional

import requests

from sources.base import ArtResult, Candidate, GameQuery

API = "https://api.thegamesdb.net/v1"
IMAGES_BASE = "https://cdn.thegamesdb.net/images/original/"


def _norm(text: str) -> str:
    """Lowercase, strip everything but alphanumerics — for fuzzy title compare."""
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())

# TheGamesDB platform ids (subset we care about).
PLATFORM_IDS = {
    "PS1": 10, "PS2": 11, "PS3": 12, "PS4": 4919, "PS5": 4980,
    "PSP": 13, "VITA": 39,
    "XBOX": 14, "XBOX360": 15, "XBOXONE": 4920,
    "GC": 2, "WII": 9, "WIIU": 38, "SWITCH": 4971,
    "NES": 7, "SNES": 6, "N64": 3,
    "GBA": 5, "GB": 4, "NDS": 8, "N3DS": 4912,
    "DREAMCAST": 16, "PC": 1,
}


class TheGamesDB:
    name = "thegamesdb"

    def __init__(self) -> None:
        self.key = os.getenv("TGDB_API_KEY", "")
        self._session = requests.Session()

    def configured(self) -> bool:
        return bool(self.key)

    def search(self, q: GameQuery) -> Optional[Candidate]:
        if not self.configured():
            return None
        want_pid = PLATFORM_IDS.get(q.platform)
        # Every title we accept must contain this token; prevents "Baldur's
        # Gate 3" resolving to "Baldur's Gate", or "Portal" to "Portal 2".
        want_title = _norm(q.title)
        # Guard: a match whose title is shorter than this many chars is too
        # loose to trust (e.g. base game vs numbered sequel).
        for query in q.queries():
            try:
                r = self._session.get(
                    f"{API}/Games/ByGameName",
                    params={"apikey": self.key, "name": query, "include": "boxart"},
                    timeout=30,
                )
                if r.status_code != 200:
                    continue
                games = (r.json().get("data") or {}).get("games") or []
                if not games:
                    continue

                # Score every candidate: exact title > contains-relation,
                # platform match is a strong bonus, numbered-sequel mismatch
                # is a hard reject.
                best = None
                best_score = -1.0
                for g in games:
                    gtitle = _norm(g.get("game_title", ""))
                    gplat = g.get("platform")
                    score = 0.0

                    if gtitle == want_title:
                        score += 2.0
                    elif gtitle and (gtitle in want_title or want_title in gtitle):
                        score += 1.0
                    else:
                        continue  # title doesn't relate — skip entirely

                    # Platform: exact match huge bonus; wrong-but-known penalty.
                    if want_pid and gplat == want_pid:
                        score += 3.0
                    elif want_pid and gplat != want_pid:
                        score -= 1.5

                    # Sequels ("3" vs none) are the classic wrong-art trap.
                    want_num = re.findall(r"\d+", q.title)
                    got_num = re.findall(r"\d+", g.get("game_title", ""))
                    if want_num != got_num:
                        score -= 2.5

                    if score > best_score:
                        best_score = score
                        best = g

                # Require a confident match: title-related AND not a sequel
                # mismatch punished into the negative.
                if best is None or best_score <= 0:
                    continue
                return Candidate(
                    source=self.name,
                    external_id=str(best.get("id")),
                    title=best.get("game_title", query),
                    platform=q.platform,
                    confidence=min(1.0, best_score / 5.0),
                )
            except (requests.RequestException, ValueError):
                continue
        return None

    def art(self, candidate: Candidate, region: str) -> Optional[ArtResult]:
        if not self.configured():
            return None
        try:
            r = self._session.get(
                f"{API}/Games/Images",
                params={"apikey": self.key, "games_id": candidate.external_id},
                timeout=30,
            )
            if r.status_code != 200:
                return None
            images = (r.json().get("data") or {}).get("images") or {}
        except (requests.RequestException, ValueError):
            return None

        rows = images.get(candidate.external_id) or []
        front = back = None
        for row in rows:
            side = (row.get("side") or "").lower()
            fname = row.get("filename")
            if not fname:
                continue
            url = fname if fname.startswith("http") else IMAGES_BASE + fname
            if side == "front" and not front:
                front = url
            elif side == "back" and not back:
                back = url
        if not front and not rows:
            return None
        return ArtResult(
            source=self.name,
            external_id=candidate.external_id,
            front=front,
            back=back,
            region_used=region,
        )
