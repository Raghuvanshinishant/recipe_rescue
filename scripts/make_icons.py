"""Draw the extension icons (16, 32, 48, 128 px) without any image library.

The mark: an orange rounded square holding a white bowl with a spoon handle rising
from it. Supersampled 4x4 per pixel for smooth edges.

    python3 scripts/make_icons.py
"""

import math
import struct
import zlib
from pathlib import Path

ORANGE = (194, 65, 12)
WHITE = (255, 255, 255)
SAMPLES = 4


def inside_rounded_square(x: float, y: float, radius: float) -> bool:
    cx = min(max(x, radius), 1 - radius)
    cy = min(max(y, radius), 1 - radius)
    return (x - cx) ** 2 + (y - cy) ** 2 <= radius**2


def inside_bowl(x: float, y: float) -> bool:
    # Lower half of an ellipse, with a flat rim at y = 0.52.
    cx, cy, rx, ry = 0.5, 0.52, 0.34, 0.26
    return y >= cy and ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1


def inside_spoon(x: float, y: float) -> bool:
    # A tilted handle from the rim up to the top right, ending in a round bowl.
    x0, y0, x1, y1, width = 0.46, 0.52, 0.70, 0.20, 0.045
    dx, dy = x1 - x0, y1 - y0
    t = max(0.0, min(1.0, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)))
    px, py = x0 + t * dx, y0 + t * dy
    on_handle = math.hypot(x - px, y - py) <= width
    on_tip = math.hypot(x - x1, y - y1) <= 0.085
    return on_handle or on_tip


def render(size: int) -> bytes:
    rows = []
    for py in range(size):
        row = bytearray([0])  # PNG filter type 0
        for px in range(size):
            bg = fg = 0
            for sy in range(SAMPLES):
                for sx in range(SAMPLES):
                    x = (px + (sx + 0.5) / SAMPLES) / size
                    y = (py + (sy + 0.5) / SAMPLES) / size
                    if inside_rounded_square(x, y, 0.22):
                        bg += 1
                        if inside_bowl(x, y) or inside_spoon(x, y):
                            fg += 1
            total = SAMPLES * SAMPLES
            alpha = bg / total
            mix = fg / bg if bg else 0
            colour = [round(o * (1 - mix) + w * mix) for o, w in zip(ORANGE, WHITE)]
            row += bytes(colour + [round(alpha * 255)])
        rows.append(bytes(row))
    return png(size, b"".join(rows))


def png(size: int, raw: bytes) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)  # 8-bit RGBA
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


if __name__ == "__main__":
    out = Path(__file__).resolve().parent.parent / "public" / "icons"
    out.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48, 128):
        (out / f"icon-{size}.png").write_bytes(render(size))
        print(f"wrote icons/icon-{size}.png")
