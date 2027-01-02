"""Generate a tileable mesh of shaded crystal faces for the MCSS texture hook."""

from math import hypot

SIZE = 64
CELLS = 5


def facet_tile():
    # Generate an irregular, periodic vertex lattice. Each pair of triangles
    # shares all its edges, including at the wrap boundary of the tile.
    seed = 1473

    def jitter():
        nonlocal seed
        seed = (seed * 1664525 + 1013904223) & 0xffffffff
        return (seed >> 28) * 0.4 - 3.0

    offsets = [(jitter(), jitter()) for _ in range(CELLS * CELLS)]

    def vertex(i, j):
        dx, dy = offsets[(i % CELLS) + (j % CELLS) * CELLS]
        return (i * SIZE / CELLS + dx, j * SIZE / CELLS + dy)

    grid = [[None] * SIZE for _ in range(SIZE)]

    def face(a, b, c, value):
        edges = []
        for (x, y), (x1, y1) in ((a, b), (b, c), (c, a)):
            dx, dy = x1 - x, y1 - y
            edges.append((x, y, dx, dy, hypot(dx, dy)))
        upper = max(edges, key=lambda e: (e[2] - 0.7 * e[3]) / e[4])
        for j in range(int(min(a[1], b[1], c[1])) - 1, int(max(a[1], b[1], c[1])) + 1):
            for i in range(int(min(a[0], b[0], c[0])) - 1, int(max(a[0], b[0], c[0])) + 1):
                px, py = i + 0.5, j + 0.5
                if any(dx * (py - y) < dy * (px - x) for x, y, dx, dy, length in edges):
                    continue
                x, y, dx, dy, length = upper
                along = ((px - x) * dx + (py - y) * dy) / (length * length)
                ridge = value >= 3 and dx * (py - y) - dy * (px - x) < length and 0.08 < along < 0.67
                grid[j % SIZE][i % SIZE] = 5 if ridge else value

    for j in range(CELLS):
        for i in range(CELLS):
            a, b = vertex(i, j), vertex(i + 1, j)
            d, c = vertex(i, j + 1), vertex(i + 1, j + 1)
            light = 3 if jitter() < 0 else 4
            shade = 0 if jitter() < 0 else 1
            if (i + j) % 2:
                face(a, b, d, shade)
                face(b, c, d, light)
            else:
                face(a, b, c, light)
                face(a, c, d, shade)
    assert all(value is not None for row in grid for value in row)
    return grid


def write_facets(path):
    # Each byte selects the two shade ramps for one packed 4-bit texel pair.
    with path.open("w") as out:
        out.write("static const u8 TeraFaces[64][32] = {\n")
        for row in facet_tile():
            packed = [lo | hi << 4 for lo, hi in zip(row[::2], row[1::2])]
            out.write("    {" + ",".join(f"0x{value:02x}" for value in packed) + "},\n")
        out.write("};\n")
