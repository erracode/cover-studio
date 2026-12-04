"""Placeholder cover generator — pure Pillow, zero network.

Produces attractive, label-accurate stand-in art so the whole pipeline (and the
web Studio) works end-to-end BEFORE any API credentials exist. Each cover is a
box-ratio rectangle with the title, platform and a colour derived from the
franchise id (stable across runs). Front and back share the palette.
"""

from __future__ import annotations

import colorsys
import hashlib
import io
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

# Standard box-cover aspect ratio (DVD-ish). Real art keeps its own ratio; the
# normalizer handles the crop. Placeholders use a clean 2:3-ish frame.
FRONT_W, FRONT_H = 600, 850


def _stable_hue(seed: str) -> float:
    h = hashlib.sha256(seed.encode("utf-8")).digest()
    return h[0] / 255.0


def _palette(seed: str) -> tuple[tuple[int, int, int], tuple[int, int, int], tuple[int, int, int]]:
    hue = _stable_hue(seed)
    bg = colorsys.hsv_to_rgb(hue, 0.55, 0.22)
    accent = colorsys.hsv_to_rgb(hue, 0.75, 0.92)
    ink = colorsys.hsv_to_rgb(hue, 0.15, 0.97)
    to255 = lambda c: tuple(int(x * 255) for x in c)  # noqa: E731
    return to255(bg), to255(accent), to255(ink)


def _load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    # Pillow's bundled DejaVu is always present; fall back to default if not.
    for name in ("DejaVuSans-Bold.ttf", "arialbd.ttf", "arial.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def _wrap(draw: ImageDraw.ImageDraw, text: str, font, max_w: int) -> list[str]:
    words = text.split()
    lines: list[str] = []
    cur = ""
    for w in words:
        trial = f"{cur} {w}".strip()
        if draw.textlength(trial, font=font) <= max_w or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def _draw_cover(seed: str, title: str, platform: str, side: str) -> Image.Image:
    bg, accent, ink = _palette(seed)
    w, h = FRONT_W, FRONT_H
    img = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(img)

    # Accent bar top (front) / footer (back)
    if side == "front":
        d.rectangle([0, 0, w, 14], fill=accent)
    else:
        d.rectangle([0, h - 14, w, h], fill=accent)

    # Corner platform tag
    tag_font = _load_font(28)
    d.rectangle([40, 40, 40 + d.textlength(platform, font=tag_font) + 32, 96], fill=accent)
    d.text((56, 54), platform, font=tag_font, fill=bg)

    if side == "front":
        title_font = _load_font(56)
        lines = _wrap(d, title, title_font, w - 100)
        y = int(h * 0.42)
        for line in lines:
            d.text((50, y), line, font=title_font, fill=ink)
            y += 66
        sub = _load_font(26)
        d.text((50, h - 90), "PLACEHOLDER · FRONT", font=sub, fill=(*accent,))
    else:
        head = _load_font(40)
        d.text((50, int(h * 0.18)), "BACK", font=head, fill=ink)
        # Fake synopsis lines
        body = _load_font(22)
        y = int(h * 0.28)
        for i in range(8):
            line_w = int((0.82 - (i % 3) * 0.12) * (w - 100))
            d.rectangle([50, y, 50 + line_w, y + 14], fill=(*ink,))
            y += 34
        sub = _load_font(26)
        d.text((50, h - 90), "PLACEHOLDER · BACK", font=sub, fill=accent)

    return img


def make_placeholder(game_id: str, title: str, platform: str, out_dir: Path) -> dict:
    """Write front.jpg + back.jpg into out_dir. Returns relative filenames."""
    out_dir.mkdir(parents=True, exist_ok=True)
    front = _draw_cover(game_id, title, platform, "front")
    back = _draw_cover(game_id + "-back", title, platform, "back")

    front_path = out_dir / "front.jpg"
    back_path = out_dir / "back.jpg"
    front.save(front_path, "JPEG", quality=88)
    back.save(back_path, "JPEG", quality=88)
    return {"front": front_path.name, "back": back_path.name,
            "width": FRONT_W, "height": FRONT_H}


def _noop(_: bytes) -> None:  # pragma: no cover
    return None
