"""LaunchBox GamesDB source — fallback 2 (HTML scrape, tertiary).

No public documented API. We scrape the LaunchBox GamesDB search + detail page
for the primary box-front image, and only surface a `back` when the detail page
exposes a back image. Kept intentionally conservative: if the layout shifts the
source simply returns None and the pipeline moves on.
"""

from __future__ import annotations

import re
from typing import Optional
from urllib.parse import quote

import requests

from sources.base import ArtResult, Candidate, GameQuery

SEARCH = "https://gamesdb.launchbox-app.com/games/results"
BASE = "https://gamesdb.launchbox-app.com"

_ID_RE = re.compile(r"/games/details/(\d+)-")
_IMG_RE = re.compile(r"/images/games/([^\"'\\]+?)-(front|back|box)[^\"'\\]*\.(?:jpg|png)", re.I)


class LaunchBox:
    name = "launchbox"

    def __init__(self) -> None:
        self._session = requests.Session()
        self._session.headers["User-Agent"] = "cover-studio/0.1 (+contact)"

    def configured(self) -> bool:
        return True  # scraping needs no key; may be rate-limited/blocked

    def search(self, q: GameQuery) -> Optional[Candidate]:
        try:
            r = self._session.get(
                SEARCH,
                params={"Name": q.title},
                timeout=30,
                allow_redirects=True,
            )
            if r.status_code != 200:
                return None
        except requests.RequestException:
            return None
        m = _ID_RE.search(r.text)
        if not m:
            return None
        return Candidate(
            source=self.name,
            external_id=m.group(1),
            title=q.title,
            platform=q.platform,
            confidence=0.5,
        )

    def art(self, candidate: Candidate, region: str) -> Optional[ArtResult]:
        try:
            r = self._session.get(
                f"{BASE}/games/details/{candidate.external_id}",
                timeout=30,
            )
            if r.status_code != 200:
                return None
        except requests.RequestException:
            return None

        found: dict[str, str] = {}
        for m in _IMG_RE.finditer(r.text):
            fname, kind = m.group(1), m.group(2).lower()
            url = f"{BASE}/images/games/{m.group(0).split('/images/games/')[-1]}"
            found.setdefault(kind, url)

        front = found.get("front") or found.get("box")
        if not front:
            return None
        return ArtResult(
            source=self.name,
            external_id=candidate.external_id,
            front=front,
            back=found.get("back"),
            region_used=region,
        )
