"""ScreenScraper source — primary. Real API, real front/back/spine.

API: https://api.screenscraper.fr/api2
Docs: https://www.screenscraper.fr/webapi2.php
Auth: devid + devpassword (developer) + user + password (account, raises quota).

Endpoints used
-------------
- jeuRecherche.php  -> find a game id by name + system id
- jeuInfos.php      -> full media list for a game id

Media types we want (region-templated, e.g. box-2D(us)):
  box-2D      front
  box-2D-back back
  box-2D-side spine

The API returns media under <medias> with { type, region, url }. Missing types
are simply absent -> we return None so the pipeline falls through.
"""

from __future__ import annotations

import os
from typing import Optional

import requests

from sources.base import ArtResult, Candidate, GameQuery

API = "https://api.screenscraper.fr/api2"

# manifest platform key -> ScreenScraper systemeid
PLATFORM_IDS = {
    "PS1": 57, "PS2": 58, "PS3": 59, "PS4": 60, "PS5": 284,
    "PSP": 61, "VITA": 62,
    "XBOX": 32, "XBOX360": 33, "XBOXONE": 34,
    "GC": 13, "WII": 16, "WIIU": 18, "SWITCH": 225,
    "NES": 3, "SNES": 4, "N64": 14,
    "GBA": 12, "GBC": 10, "GB": 9, "NDS": 15, "N3DS": 17,
    "DREAMCAST": 23, "SATURN": 22, "MEGADRIVE": 1,
    "PC": 138,
}

REGION_FALLBACK = ["us", "wor", "eu", "jp"]


class ScreenScraper:
    name = "screenscraper"

    def __init__(self) -> None:
        self.devid = os.getenv("SS_DEVID", "")
        self.devpassword = os.getenv("SS_DEVPASSWORD", "")
        self.user = os.getenv("SS_USER", "")
        self.password = os.getenv("SS_PASSWORD", "")
        self._session = requests.Session()
        self._session.headers["User-Agent"] = "cover-studio/0.1"

    def configured(self) -> bool:
        return bool(self.devid and self.devpassword)

    def _auth(self) -> dict:
        p = {
            "devid": self.devid,
            "devpassword": self.devpassword,
            "softname": "cover-studio",
            "output": "json",
        }
        if self.user:
            p["ssid"] = self.user
            p["sspassword"] = self.password
        return p

    def search(self, q: GameQuery) -> Optional[Candidate]:
        if not self.configured():
            return None
        systemeid = PLATFORM_IDS.get(q.platform)
        if not systemeid:
            return None

        for query in q.queries():
            params = {**self._auth(), "systemeid": systemeid, "recherche": query}
            try:
                r = self._session.get(f"{API}/jeuRecherche.php", params=params, timeout=30)
                if r.status_code != 200:
                    continue
                data = r.json().get("response", {})
                games = data.get("jeux") or []
                if not games:
                    continue
                first = games[0]
                gid = str(first.get("id"))
                nom = (first.get("noms") or [{}])[0].get("text") or query
                return Candidate(
                    source=self.name,
                    external_id=gid,
                    title=nom,
                    platform=q.platform,
                    confidence=1.0 if nom.lower() == q.title.lower() else 0.6,
                )
            except (requests.RequestException, ValueError):
                continue
        return None

    def art(self, candidate: Candidate, region: str) -> Optional[ArtResult]:
        if not self.configured():
            return None
        params = {**self._auth(), "gameid": candidate.external_id}
        try:
            r = self._session.get(f"{API}/jeuInfos.php", params=params, timeout=30)
            if r.status_code != 200:
                return None
            data = r.json().get("response", {}).get("jeu", {})
        except (requests.RequestException, ValueError):
            return None

        medias = data.get("medias") or []
        by_type: dict[str, list[dict]] = {}
        for m in medias:
            by_type.setdefault(m.get("type", ""), []).append(m)

        def pick(media_type: str) -> Optional[str]:
            """Prefer requested region, then the fallback chain, then anything."""
            entries = by_type.get(media_type, [])
            if not entries:
                return None
            order = [region] + [r for r in REGION_FALLBACK if r != region]
            for reg in order:
                for e in entries:
                    if e.get("region") == reg:
                        return e.get("url")
            return entries[0].get("url")

        front = pick("box-2D")
        if not front:
            return None
        return ArtResult(
            source=self.name,
            external_id=candidate.external_id,
            front=front,
            back=pick("box-2D-back"),
            spine=pick("box-2D-side"),
            region_used=region,
        )
