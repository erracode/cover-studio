"""TMDB source — movie posters (front-only).

API: https://api.themoviedb.org/3
Docs: https://developer.themoviedb.org/reference/intro/getting-started
Key:  https://www.themoviedb.org/settings/api  (gratis)

Por qué esta fuente
-------------------
Las películas no viven en ScreenScraper/TheGamesDB/SteamGridDB (esos son
juegos). TMDB tiene el póster oficial en alta resolución para casi cualquier
film. NO hay contraportada: solo frente.

Estrategia
----------
- /search/movie?query=...&year=...   -> [{id, title, release_date, ...}]
- /movie/{id}                        -> {poster_path, ...}
  El póster se arma como https://image.tmdb.org/t/p/original{poster_path}.

Los pósters son ~2:3 (ratio ~0.667). NO recortamos: el pipeline normaliza con
`contain` sobre blanco 750x938, igual que el resto de las fuentes, así el arte
entra completo con barras laterales blancas.
"""

from __future__ import annotations

import os
import re
from typing import Optional
from urllib.parse import quote

import requests

from sources.base import ArtResult, Candidate, GameQuery

API = "https://api.themoviedb.org/3"
IMG_BASE = "https://image.tmdb.org/t/p/original"
# Idioma principal en español; si no hay resultados se reintenta en inglés.
LANG_PRIMARY = "en-US"
LANG_FALLBACK = "en-US"


def _norm(text: str) -> str:
    """Minúsculas, solo alfanuméricos — para comparar títulos difusamente."""
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())


def _year_of(release_date: str) -> Optional[int]:
    m = re.match(r"(\d{4})", release_date or "")
    return int(m.group(1)) if m else None


class TMDb:
    name = "tmdb"

    def __init__(self) -> None:
        self.key = os.getenv("TMDB_API_KEY", "").strip()
        self._session = requests.Session()

    def configured(self) -> bool:
        return bool(self.key)

    # ── helpers internos ────────────────────────────────────────────────────
    def _get(self, path: str, params: Optional[dict] = None) -> Optional[dict]:
        try:
            query = dict(params or {})
            query["api_key"] = self.key
            r = self._session.get(f"{API}{path}", params=query, timeout=30)
            if r.status_code != 200:
                return None
            return r.json()
        except (requests.RequestException, ValueError):
            return None

    def search_all(self, query: str, year: Optional[int] = None) -> list[dict]:
        """Resultados crudos de búsqueda (para el autocompletado del UI)."""
        if not self.configured():
            return []
        params: dict = {"query": query, "language": LANG_PRIMARY}
        if year:
            params["year"] = year
        payload = self._get("/search/movie", params)
        results = (payload or {}).get("results") or []
        # Fallback a inglés si el idioma principal no devolvió nada.
        if not results and LANG_PRIMARY != LANG_FALLBACK:
            params["language"] = LANG_FALLBACK
            payload = self._get("/search/movie", params)
            results = (payload or {}).get("results") or []
        return results if isinstance(results, list) else []

    # ── Source protocol ─────────────────────────────────────────────────────
    def search(self, q: GameQuery) -> Optional[Candidate]:
        if not self.configured():
            return None
        want = _norm(q.title)
        best = None
        best_score = -1.0
        for query in q.queries():
            results = self.search_all(query, q.year)
            if not results:
                continue
            for m in results:
                title = m.get("title") or m.get("original_title") or ""
                got = _norm(title)
                if not got:
                    continue
                score = 0.0
                if got == want:
                    score += 2.0
                elif got in want or want in got:
                    score += 1.0
                else:
                    continue
                # El año es el desambiguador fuerte (remakes con el mismo
                # título). Coincidencia exacta suma; un año lejano resta.
                got_year = _year_of(m.get("release_date", ""))
                if q.year and got_year:
                    if got_year == q.year:
                        score += 2.0
                    elif abs(got_year - q.year) <= 1:
                        score += 0.5
                    else:
                        score -= 1.5
                if score > best_score:
                    best_score = score
                    best = m
            if best is not None and best_score >= 3.0:
                break
        if best is None or best_score <= 0:
            return None
        return Candidate(
            source=self.name,
            external_id=str(best.get("id")),
            title=best.get("title", q.title),
            platform=q.platform,
            confidence=min(1.0, best_score / 4.0),
        )

    def art(self, candidate: Candidate, region: str) -> Optional[ArtResult]:
        if not self.configured():
            return None
        payload = self._get(f"/movie/{candidate.external_id}", {"language": LANG_PRIMARY})
        poster_path = (payload or {}).get("poster_path")
        if not poster_path:
            # Reintenta en inglés (algunos films no tienen póster localizado).
            payload = self._get(f"/movie/{candidate.external_id}", {"language": LANG_FALLBACK})
            poster_path = (payload or {}).get("poster_path")
        if not poster_path:
            return None
        return ArtResult(
            source=self.name,
            external_id=candidate.external_id,
            front=f"{IMG_BASE}{poster_path}",
            back=None,  # TMDB no tiene contraportada.
            region_used=region,
        )
