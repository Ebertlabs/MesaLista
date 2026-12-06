"""Generate the small, dependency-free raster icons used by the PWA manifest."""

from pathlib import Path
import struct
import zlib


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
SCALE = 4

COLORS = {
    "background": (53, 87, 62, 255),
    "plate": (245, 244, 236, 255),
    "plate_inner": (220, 232, 212, 255),
    "bowl": (255, 254, 250, 255),
    "green": (53, 87, 62, 255),
    "orange": (242, 166, 90, 255),
    "lime": (216, 237, 145, 255),
}


def sample_color(x, y):
    # A simple top-down bowl and a few bright ingredients, drawn on a plate.
    dx = x - 0.5
    dy = y - 0.516
    radius = (dx * dx + dy * dy) ** 0.5
    if radius <= 0.255:
        color = COLORS["plate_inner"]
    elif radius <= 0.31:
        color = COLORS["plate"]
    else:
        color = COLORS["background"]

    bowl_top = 0.498
    bowl_bottom = 0.785
    half_width = 0.292 - max(0.0, y - bowl_top) * 0.48
    if bowl_top <= y <= bowl_bottom and abs(dx) <= half_width:
        color = COLORS["bowl"]

    if abs(y - bowl_top) < 0.012 and abs(dx) <= 0.292:
        color = COLORS["green"]

    for cx, cy, r, ingredient in (
        (0.398, 0.30, 0.025, "orange"),
        (0.607, 0.278, 0.020, "lime"),
        (0.664, 0.375, 0.018, "orange"),
        (0.34, 0.38, 0.014, "lime"),
    ):
        if (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
            color = COLORS[ingredient]
    return color


def pixel_color(px, py, size):
    counts = [0, 0, 0, 0]
    for sy in range(SCALE):
        for sx in range(SCALE):
            x = (px + (sx + 0.5) / SCALE) / size
            y = (py + (sy + 0.5) / SCALE) / size
            color = sample_color(x, y)
            for channel in range(4):
                counts[channel] += color[channel]
    return bytes((value + SCALE * SCALE // 2) // (SCALE * SCALE) for value in counts)


def png_chunk(chunk_type, payload):
    return struct.pack(">I", len(payload)) + chunk_type + payload + struct.pack(">I", zlib.crc32(chunk_type + payload) & 0xFFFFFFFF)


def write_icon(size):
    scanlines = bytearray()
    for y in range(size):
        scanlines.append(0)  # PNG filter type 0: no filtering.
        for x in range(size):
            scanlines.extend(pixel_color(x, y, size))

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    content = b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", header) + png_chunk(b"IDAT", zlib.compress(bytes(scanlines), 9)) + png_chunk(b"IEND", b"")
    (ASSETS / f"icon-{size}.png").write_bytes(content)


if __name__ == "__main__":
    ASSETS.mkdir(exist_ok=True)
    write_icon(192)
    write_icon(512)

