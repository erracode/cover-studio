"""The Cover Project source — fallback 3 (HTML scrape, tertiary).

Cover Project hosts *full wraparound* covers (front+spine+back as one sheet) in
print resolution — exactly what you want for a two-sided keychain. There is no
API; we search the site and pull listed cover links. Because the wraparound is a
single image, we only expose it as `front` (the normalizer can later split it if
we add a template). Kept minimal and resilient.
"""

from __future__ import annotations

import re
from typing import Optional

import requests

from sources.base import ArtResult, Candidate, GameQuery

BASE = "https://www.thecoverproject.net"
SEARCH = "https://www.thecoverproject.net/search.php"

_HREF_RE = re.compile(r"href=['\"]([^'\"]*coversheet[^'\"]*)['\"]", re.I)


class CoverProject:
    name = "coverproject"

    def __init__(self) -> None:
        self._session = requests.Session()
        self._session.headers["User-Agent"] = "cover-studio/0.1 (+contact)"

    def configured(self) -> bool:
        return True

    def search(self, q: GameQuery) -> Optional[Candidate]:
        try:
            r = self._session.get(SEARCH, params={"q": q.title}, timeout=30)
            if r.status_code != 200:
                return None
        except requests.RequestException:
            return None
        if q.title.split()[0].lower() not in r.text.lower():
            return None
        return Candidate(
            source=self.name,
            external_id=q.title,
            title=q.title,
            platform=q.platform,
            confidence=0.4,
        )

    def art(self, candidate: Candidate, region: str) -> Optional[ArtResult]:
        # Cover Project requires navigating the cover list; treated as manual/
        # best-effort. Returns None unless a direct coversheet link is visible.
        try:
            r = self._session.get(SEARCH, params={"q": candidate.title}, timeout=30)
            if r.status_code != 200:
                return None
        except requests.RequestException:
            return None
        m = _HREF_RE.search(r.text)
        if not m:
            return None
        url = m.group(1)
        if url.startswith("/"):
            url = BASE + url
        return ArtResult(
            source=self.name,
            external_id=candidate.external_id,
            front=url,
            region_used=region,
        )
