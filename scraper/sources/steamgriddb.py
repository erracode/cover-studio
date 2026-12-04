"""SteamGridDB source — high-quality community art (vertical grids).

API: https://www.steamgriddb.com/api/v2
Docs: https://www.steamgriddb.com/api/v2  (Bearer key)
Key:  https://www.steamgriddb.com/profile/preferences/api  (free)

Why this source
---------------
SteamGridDB hosts *clean* covers at high resolution — ideal as a replacement
for a bad box scan. It is Steam-centric but the library covers most consoles
because the community uploads console-style grids. There is NO back cover.

Strategy
--------
- /search/autocomplete/{query}          -> [{id, name, release_date, ...}]
- /grids/game/{id}?types=static         -> [{url, thumb, width, height, score, ...}]

We keep only *vertical* grids (height > width) and pick the highest-scored one,
preferring larger images. The pipeline normalizes it to 750x938 with `contain`,
so a 600x900 (2:3) grid gets small white side bars but the art stays complete.
"""

from __future__ import annotations

import os
import re
from typing import Optional
from urllib.parse import quote

import requests

from sources.base import ArtResult, Candidate, GameQuery

API = "https://www.steamgriddb.com/api/v2"


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())


class SteamGridDB:
    name = "steamgriddb"

    def __init__(self) -> None:
        self.key = os.getenv("SGDB_API_KEY", "").strip()
        self._session = requests.Session()
        if self.key:
            self._session.headers["Authorization"] = f"Bearer {self.key}"

    def configured(self) -> bool:
        return bool(self.key)

    # ── internal helpers ────────────────────────────────────────────────────
    def _get(self, path: str, params: Optional[dict] = None) -> Optional[list]:
        try:
            r = self._session.get(f"{API}{path}", params=params or {}, timeout=30)
            if r.status_code != 200:
                return None
            payload = r.json()
            if not payload.get("success"):
                return None
            # data can be a list or an object depending on the endpoint.
            return payload.get("data")
        except (requests.RequestException, ValueError):
            return None

    def search_all(self, query: str) -> list[dict]:
        """Raw autocomplete results (for the Cover Fixer UI)."""
        if not self.configured():
            return []
        data = self._get(f"/search/autocomplete/{quote(query)}")
        return data if isinstance(data, list) else []

    def grids_all(self, game_id: str | int) -> list[dict]:
        """Raw vertical-grid results for one game (for the Cover Fixer UI)."""
        if not self.configured():
            return []
        data = self._get(
            f"/grids/game/{game_id}",
            params={"types": "static", "nsfw": "false", "humor": "false"},
        )
        if not isinstance(data, list):
            return []
        # Vertical only (portrait). The v2 API returns score/upvotes as 0 for
        # most grids, so we cannot rank by popularity — order by resolution
        # (largest area first = most detail for print).
        vertical = [g for g in data if g.get("height", 0) > g.get("width", 0)]
        vertical.sort(
            key=lambda g: (g.get("width", 0) * g.get("height", 0), g.get("width", 0)),
            reverse=True,
        )
        return vertical

    # ── Source protocol ─────────────────────────────────────────────────────
    def search(self, q: GameQuery) -> Optional[Candidate]:
        if not self.configured():
            return None
        want = _norm(q.title)
        want_num = re.findall(r"\d+", q.title)
        best = None
        best_score = -1.0
        for query in q.queries():
            results = self.search_all(query)
            if not results:
                continue
            for g in results:
                name = g.get("name", "")
                got = _norm(name)
                if not got:
                    continue
                score = 0.0
                if got == want:
                    score += 2.0
                elif got in want or want in got:
                    score += 1.0
                else:
                    continue
                # Same sequel-digit set as the query; mismatches are the main
                # wrong-art trap (e.g. "Tekken 5" vs "Tekken 7").
                got_num = re.findall(r"\d+", name)
                if got_num == want_num:
                    score += 1.0
                elif got_num != want_num:
                    score -= 2.0
                if score > best_score:
                    best_score = score
                    best = g
            if best is not None and best_score >= 2.0:
                break
        if best is None or best_score <= 0:
            return None
        return Candidate(
            source=self.name,
            external_id=str(best.get("id")),
            title=best.get("name", q.title),
            platform=q.platform,
            confidence=min(1.0, best_score / 4.0),
        )

    def art(self, candidate: Candidate, region: str) -> Optional[ArtResult]:
        grids = self.grids_all(candidate.external_id)
        if not grids:
            return None
        # grids_all already sorted by resolution (largest first).
        top = grids[0]
        url = top.get("url")
        if not url:
            return None
        return ArtResult(
            source=self.name,
            external_id=candidate.external_id,
            front=url,
            back=None,  # SGDB has no back covers.
            region_used=region,
        )
