"""Image normalization — fit box art to the print template WITHOUT cropping.

History: this used to center-crop ("cover") to the 750x938 keychain ratio. That
sliced the top/bottom off taller scans (PS1/PS2/PS3/Xbox banners got cut in
half). We now *contain* (letterbox onto white) so the full art is always kept.
The print pipeline's `art` mode does the same thing at imposition time, so the
two stay consistent.
"""

from __future__ import annotations

import io
from dataclasses import dataclass
from pathlib import Path

import requests
from PIL import Image, ImageOps


# Target print pixel size @ ~300 DPI for a small acrylic (edit with real mm).
@dataclass(frozen=True)
class Template:
    width: int = 750
    height: int = 938          # ~4:5 portrait
    bleeds: int = 12           # extra px on each edge for the acrylic bevel


DEFAULT_TEMPLATE = Template()


def _download(url: str, session: requests.Session) -> bytes:
    r = session.get(url, timeout=60)
    r.raise_for_status()
    return r.content


def contain(img: Image.Image, tpl: Template = DEFAULT_TEMPLATE,
            fill: tuple[int, int, int] = (255, 255, 255)) -> Image.Image:
    """Fit the whole image inside the template, padding with `fill`. No crop."""
    img = img.copy()
    img.thumbnail((tpl.width, tpl.height), Image.LANCZOS)
    canvas = Image.new("RGB", (tpl.width, tpl.height), fill)
    x = (tpl.width - img.width) // 2
    y = (tpl.height - img.height) // 2
    canvas.paste(img, (x, y))
    return canvas


def normalize_from_url(url: str, out_path: Path, session: requests.Session,
                       tpl: Template = DEFAULT_TEMPLATE) -> bool:
    try:
        raw = _download(url, session)
        img = Image.open(io.BytesIO(raw)).convert("RGB")
    except (requests.RequestException, OSError):
        return False
    img = ImageOps.exif_transpose(img)
    out = contain(img, tpl)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out.save(out_path, "JPEG", quality=92)
    return True


def normalize_file_bytes(raw: bytes, out_path: Path,
                         tpl: Template = DEFAULT_TEMPLATE) -> bool:
    try:
        img = Image.open(io.BytesIO(raw)).convert("RGB")
    except OSError:
        return False
    img = ImageOps.exif_transpose(img)
    out = contain(img, tpl)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out.save(out_path, "JPEG", quality=92)
    return True
