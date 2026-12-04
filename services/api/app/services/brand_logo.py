"""The DataPilot mark (white stacked layers on a dark rounded square) as a PNG, drawn in code.

It mirrors apps/web/src/app/icon.svg so documents we generate carry the same logo as the app,
without shipping a binary file or needing an image library.
"""

import struct
import zlib
from functools import lru_cache

import numpy as np

_BG = (0x1D, 0x1D, 0x1F)
_FG = (0xFF, 0xFF, 0xFF)

# Lucide "layers" icon in its 24-unit space, as polylines (closed where the first point repeats).
_LAYERS: list[list[tuple[float, float]]] = [
    [(12.0, 2.18), (2.6, 6.45), (12.0, 10.85), (21.4, 6.45), (12.0, 2.18)],
    [(2.0, 12.0), (12.0, 16.6), (22.0, 12.0)],
    [(2.0, 17.0), (12.0, 21.6), (22.0, 17.0)],
]


def _segment_distance(px: np.ndarray, py: np.ndarray, a: tuple[float, float], b: tuple[float, float]) -> np.ndarray:
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    t = np.clip(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0.0, 1.0)
    return np.hypot(px - (ax + t * dx), py - (ay + t * dy))


def _png(rgba: np.ndarray) -> bytes:
    height, width, _ = rgba.shape
    raw = b"".join(b"\x00" + rgba[y].tobytes() for y in range(height))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


@lru_cache(maxsize=4)
def datapilot_logo_png(size: int = 256) -> bytes:
    """Render the logo at `size` x `size` pixels with 4x4 supersampled anti-aliasing."""
    ss = 4
    n = size * ss
    # Pixel centres in the SVG's 32-unit space.
    coords = (np.arange(n) + 0.5) * (32.0 / n)
    x, y = np.meshgrid(coords, coords)

    # Rounded square (rx = 8).
    r = 8.0
    qx = np.abs(x - 16.0) - (16.0 - r)
    qy = np.abs(y - 16.0) - (16.0 - r)
    outside = np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - r
    bg_mask = outside <= 0

    # Icon strokes: translate(6 6) scale(0.8333), stroke width 1.8 in icon units.
    scale = 0.8333
    ix, iy = (x - 6.0) / scale, (y - 6.0) / scale
    half_width = 1.8 / 2
    stroke = np.zeros_like(bg_mask)
    for line in _LAYERS:
        for a, b in zip(line, line[1:]):
            stroke |= _segment_distance(ix, iy, a, b) <= half_width

    def downsample(mask: np.ndarray) -> np.ndarray:
        return mask.reshape(size, ss, size, ss).mean(axis=(1, 3))

    bg_cov = downsample(bg_mask)
    fg_cov = downsample(stroke & bg_mask)

    rgba = np.zeros((size, size, 4), dtype=np.float64)
    for i in range(3):
        rgba[..., i] = _BG[i] * (1 - fg_cov) + _FG[i] * fg_cov
    # Transparency comes from the rounded square's edge only.
    rgba[..., 3] = bg_cov * 255
    return _png(np.clip(np.round(rgba), 0, 255).astype(np.uint8))
