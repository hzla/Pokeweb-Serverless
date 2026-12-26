"""Generate identical fixed-point lookup tables for the DLL and browser controller."""
import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent


def write_particle_tables(file):
    # Project a unit circle at a 1:4 tilt. Shared by every orbit segment.
    file.write("static const struct { u16 rotation, speed; } ellipse[128] = {\n")
    for i in range(128):
        a = i * math.tau / 128
        x, y = -math.sin(a), -.25 * math.cos(a)
        rotation = round(math.atan2(y, x) * 65536 / math.tau) & 65535
        file.write(f"    {{{rotation}, {round(4096 * math.hypot(x, y))}}},\n")
    file.write("};\nstatic const u16 inverse[192] = {\n")
    for i in range(192):
        file.write(f"    {round((1 << 22) / max(80, 16 * i))},\n")
    file.write("};\nstatic const u16 limb[65] = {\n")
    for i in range(65):
        file.write(f"    {round(4096 * math.sqrt(1 - (i / 64) ** 2))},\n")
    file.write("};\n")
    # Curve vertices for two tapered trails. Use the projected tangent
    # including the vertical rise, especially where an orbit turns back.
    file.write("static const struct { short x, y, z; u16 angle, halfWidth; } trails[2][57] = {\n")
    for phase in (3300, 37640):
        def point(f):
            t = min(1, max(0, f / 55))
            t = t * t * (3 - 2 * t)
            a = math.tau * (phase + f * 1660) / 65536
            radius = 9600 - 8860 * t
            return (1024 * t + radius * math.cos(a), 6900 - 17800 * t + .25 * radius * math.sin(a),
                    3340 * math.sin(a))
        file.write("    {\n")
        for f in range(57):
            x, y, z = point(f)
            x0, y0, _ = point(f - 1)
            x1, y1, _ = point(f + 1)
            angle = round(math.atan2(y0 - y1, x1 - x0) * 65536 / math.tau) & 65535
            size = round(.39 * math.hypot(x1 - x0, y1 - y0)) + 107
            file.write(f"        {{{round(x)}, {round(y)}, {round(z)}, {angle}, {size}}},\n")
        file.write("    },\n")
    file.write("};\n")
    # Same joints as the diffuse light baked into the indexed shell.
    fracture = json.loads((HERE / "content/fractures.json").read_text())
    for key, t in zip(["BEGIN", "FIRST", "SECOND", "PUSH", "BURST"],
                      [fracture["start"], *fracture["hits"], fracture["burst"]]):
        # The form refresh pauses particle simulation on the first impact.
        delay = fracture["refreshTicks"] if key in ("SECOND", "PUSH", "BURST") else 0
        file.write(f"#define CRACK_{key} {t * 2 - delay}\n")
    file.write("static const struct { short x, y; u16 halfLength, angle, stage; } fissures[] = {\n")
    for line in fracture["lines"]:
        for (x, y), (u, v) in zip(line["points"], line["points"][1:]):
            angle = round(math.atan2(y - v, u - x) * 65536 / math.tau) & 65535
            half = round(math.hypot(x - u, y - v) * 2048)
            file.write(f"    {{{round((x+u)*2048)}, {round((y+v)*2048)}, {half}, {angle}, {line['stage']}}},\n")
    file.write("};\n")
