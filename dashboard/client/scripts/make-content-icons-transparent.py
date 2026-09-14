#!/usr/bin/env python3
"""Strip white and pastel circle backgrounds from design-guide content icon PNGs."""

from __future__ import annotations

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
ICONS_DIR = ROOT / 'public' / 'content-icons'
BRAND_LOGO = ROOT / 'public' / 'branding' / 'tiemac-header-logo.png'


def is_icon_background(r: int, g: int, b: int, a: int) -> bool:
    if a < 10:
        return True
    maximum = max(r, g, b)
    minimum = min(r, g, b)
    luminance = (r + g + b) / 3
    saturation = (maximum - minimum) / maximum if maximum else 0.0
    if luminance > 245 and saturation < 0.12:
        return True
    if luminance > 175 and saturation < 0.28:
        return True
    if luminance > 155 and saturation < 0.18:
        return True
    return False


def is_logo_background(r: int, g: int, b: int, a: int) -> bool:
    if a < 10:
        return True
    return r > 250 and g > 250 and b > 250


def transparentize(path: Path, predicate) -> int:
    image = Image.open(path).convert('RGBA')
    pixels = image.load()
    changed = 0
    for y in range(image.height):
        for x in range(image.width):
            rgba = pixels[x, y]
            if predicate(*rgba):
                pixels[x, y] = (rgba[0], rgba[1], rgba[2], 0)
                changed += 1
    image.save(path, optimize=True)
    return changed


def main() -> None:
    icon_count = 0
    for icon_path in sorted(ICONS_DIR.glob('*.png')):
        changed = transparentize(icon_path, is_icon_background)
        print(f'{icon_path.name}: {changed} px cleared')
        icon_count += 1

    if BRAND_LOGO.exists():
        changed = transparentize(BRAND_LOGO, is_logo_background)
        print(f'{BRAND_LOGO.name}: {changed} px cleared')

    print(f'Processed {icon_count} content icons.')


if __name__ == '__main__':
    main()
