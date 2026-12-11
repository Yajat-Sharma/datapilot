"""The DataPilot mark (a circle, a triangle and a bar stacked on a dark rounded square) as a PNG.

It mirrors apps/web/src/app/icon.svg so documents we generate carry the same logo as the app,
without shipping a binary file or needing an image library.
"""

import struct
import zlib
from functools import lru_cache

import numpy as np

_BG = (0x1D, 0x1D, 0x1F)
_CIRCLE = (0x2B, 0x8C, 0xFF)
_TRIANGLE = (0xBB, 0xBB, 0xBC)
_BAR = (0xFF, 0xFF, 0xFF)


def _rounded_rect(x: np.ndarray, y: np.ndarray, x0: float, y0: float, w: float, h: float, r: float) -> np.ndarray:
    cx, cy = x0 + w / 2, y0 + h / 2
    qx = np.abs(x - cx) - (w / 2 - r)
    qy = np.abs(y - cy) - (h / 2 - r)
    return np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - r <= 0


def _triangle(x: np.ndarray, y: np.ndarray, a, b, c) -> np.ndarray:
    def side(p, q):
        return (x - q[0]) * (p[1] - q[1]) - (p[0] - q[0]) * (y - q[1])

    d1, d2, d3 = side(a, b), side(b, c), side(c, a)
    has_neg = (d1 < 0) | (d2 < 0) | (d3 < 0)
    has_pos = (d1 > 0) | (d2 > 0) | (d3 > 0)
    return ~(has_neg & has_pos)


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

    bg_mask = _rounded_rect(x, y, 0.0, 0.0, 32.0, 32.0, 8.0)
    shapes = [
        (np.hypot(x - 16.0, y - 8.2) <= 3.1, _CIRCLE),
        (_triangle(x, y, (16.0, 12.6), (23.2, 21.2), (8.8, 21.2)), _TRIANGLE),
        (_rounded_rect(x, y, 7.0, 22.6, 18.0, 4.2, 1.6), _BAR),
    ]

    def downsample(mask: np.ndarray) -> np.ndarray:
        return mask.reshape(size, ss, size, ss).mean(axis=(1, 3))

    rgba = np.zeros((size, size, 4), dtype=np.float64)
    for i in range(3):
        rgba[..., i] = _BG[i]
    for mask, colour in shapes:
        cov = downsample(mask & bg_mask)
        for i in range(3):
            rgba[..., i] = rgba[..., i] * (1 - cov) + colour[i] * cov
    # Transparency comes from the rounded square's edge only.
    rgba[..., 3] = downsample(bg_mask) * 255
    return _png(np.clip(np.round(rgba), 0, 255).astype(np.uint8))
