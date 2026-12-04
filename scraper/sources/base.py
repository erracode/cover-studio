"""Shared types + the Source interface every box-art provider implements.

The pipeline only ever talks to this interface, so adding a provider later
(LaunchBox, Cover Project, MobyGames…) is a drop-in — no pipeline changes.

Design notes
------------
- `search()` returns lightweight candidates; `art()` returns download URLs so
  the pipeline controls caching + rate limiting (a source never downloads).
- `None` from `art()` means "this source has nothing usable" -> next in chain.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol, Optional


@dataclass(frozen=True)
class GameQuery:
    """What the pipeline knows about a game from the manifest."""
    id: str
    title: str
    platform: str          # manifest key, e.g. "PS2"
    year: int
    region: str = "us"
    search: tuple[str, ...] = ()   # alternate query strings, in priority order

    def queries(self) -> list[str]:
        """Ordered query strings to try: explicit alternates first, then title."""
        out = list(self.search)
        if self.title not in out:
            out.append(self.title)
        return out


@dataclass(frozen=True)
class Candidate:
    """A source's best guess for a game, before art is fetched."""
    source: str
    external_id: str
    title: str
    platform: str
    confidence: float = 0.0


@dataclass
class ArtResult:
    """Download URLs for a candidate. Missing fields are simply None."""
    source: str
    external_id: str
    front: Optional[str] = None
    back: Optional[str] = None
    spine: Optional[str] = None
    region_used: Optional[str] = None
    extra: dict = field(default_factory=dict)

    def has_front(self) -> bool:
        return bool(self.front)

    def has_back(self) -> bool:
        return bool(self.back)


class Source(Protocol):
    """Every box-art provider implements this. Sync on purpose — the pipeline
    runs single-threaded to stay courteous with free API quotas."""
    name: str

    def search(self, q: GameQuery) -> Optional[Candidate]: ...

    def art(self, candidate: Candidate, region: str) -> Optional[ArtResult]: ...
