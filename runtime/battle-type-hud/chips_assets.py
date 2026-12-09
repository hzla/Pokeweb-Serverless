"""Generate the italic-chip type icon assets (assets-chips.h/.json).

Each chip is a 12-pixel-wide parallelogram that leans one pixel per two rows,
like the HUD's HP/EXP lettering, in a 16x9 box. A dual type stacks two chips
that share one outline row; a monotype is one chip centered on the stack.
Symbols are hand-drawn 8x7 pixel art (chip-symbols.json), placed upright at
chip x=4..11, y=1..7. Electric reuses the circular icons' 4x6 bolt. Only build/{W2,B2}-resource-*.bin are read, so this runs
without the ROMs that configure.py needs.
"""
from pathlib import Path
import json

HERE = Path(__file__).resolve().parent
NAMES = 'Normal Fighting Flying Poison Ground Rock Bug Ghost Steel Fire Water Grass Electric Psychic Ice Dragon Dark Fairy'.split()
WIDTH, HEIGHT, LEAN = 16, 9, 2
CHIP = 12
SYMBOL_X, SYMBOL_Y = 4, 1
# Native samples cover x=0..29, y=15..31: the farthest stack (enemy triple
# anchor 56, stackLeft 9) reaches x=28.
BACK_WIDTH, BACK_TOP, BACK_HEIGHT = 30, 15, 17


def bit(x):
    return 0x8000 >> x


def chip_outline():
    rows = []
    for y in range(HEIGHT):
        left = (HEIGHT - 1 - y) // LEAN
        rows.append(sum(bit(x) for x in range(left, left + CHIP)))
    return rows


def erode(rows):
    def on(x, y):
        return 0 <= y < HEIGHT and 0 <= x < WIDTH and bool(rows[y] & bit(x))
    return [sum(bit(x) for x in range(WIDTH)
                if on(x, y) and on(x - 1, y) and on(x + 1, y) and on(x, y - 1) and on(x, y + 1))
            for y in range(HEIGHT)]


def symbols(fill):
    art = json.loads((HERE / 'chip-symbols.json').read_text())
    assert list(art) == NAMES
    out = []
    for name in NAMES:
        grid = art[name]
        assert len(grid) == 7 and all(len(row) == 8 and set(row) <= {'.', '#'} for row in grid), name
        rows = [0] * HEIGHT
        for y, line in enumerate(grid):
            for x, c in enumerate(line):
                if c == '#':
                    rows[SYMBOL_Y + y] |= bit(SYMBOL_X + x)
        assert any(rows), name
        assert all(not rows[y] & ~fill[y] for y in range(HEIGHT)), f'{name} leaves the chip interior'
        out.append(rows)
    return out


def background(raw):
    data = raw[48:]
    packed = bytearray((BACK_WIDTH * BACK_HEIGHT + 1) // 2)
    for y in range(BACK_HEIGHT):
        for x in range(BACK_WIDTH):
            row = y + BACK_TOP
            v = (data[((row // 8) * 8 + x // 8) * 32 + (row % 8) * 4 + (x % 8) // 2] >> ((x & 1) * 4)) & 15
            v = 2 if v in (4, 15) else v
            i = y * BACK_WIDTH + x
            packed[i // 2] |= v << ((i & 1) * 4)
    return list(packed)


def background_table(raws, comment):
    """raws: the four panel NCGRs (438, 435, 444, 441) as decompressed bytes."""
    tables = [background(raws[member]) for member in (438, 435, 444, 441)]
    size = (BACK_WIDTH * BACK_HEIGHT + 1) // 2
    text = comment + '\n'
    text += f'constexpr u8 PanelBackground[4][{size}] = {{\n'
    text += ''.join('  {' + ','.join(map(str, t)) + '},\n' for t in tables) + '};\n'
    return text


def main():
    outline = chip_outline()
    fill = erode(outline)
    rows = symbols(fill)
    colors = json.loads((HERE / 'assets-circular.json').read_text())['rgb555']
    text = '// Italic chips: 12-wide parallelograms leaning 1 px per 2 rows in a 16x9 box.\n'
    text += f'constexpr u16 Fill[{HEIGHT}] = {{' + ','.join(map(str, fill)) + '};\n'
    text += f'constexpr u16 Outline[{HEIGHT}] = {{' + ','.join(map(str, outline)) + '};\n'
    text += f'constexpr u16 Symbols[18][{HEIGHT}] = {{\n' + ''.join(
        '  {' + ','.join(map(str, r)) + '}, // ' + n + '\n' for r, n in zip(rows, NAMES)) + '};\n'
    text += 'constexpr u16 Colors[18] = {' + ','.join(hex(v) for v in colors) + '};\n'
    text += f'static_assert(sizeof(Fill)+sizeof(Outline)+sizeof(Symbols)+sizeof(Colors)=={2 * HEIGHT * 20 + 36}, "asset budget");\n'
    build = HERE / 'build'
    raws = {}
    for member in (438, 435, 444, 441):
        raws[member] = (build / f'W2-resource-{member}.bin').read_bytes()
        assert (build / f'B2-resource-{member}.bin').read_bytes()[48:] == raws[member][48:]
    text += background_table(raws, f'// Verified native x=0..{BACK_WIDTH - 1}, y={BACK_TOP}..{BACK_TOP + BACK_HEIGHT - 1} pixels, packed in four bits.')
    (HERE / 'assets-chips.h').write_text(text)
    (HERE / 'assets-chips.json').write_text(json.dumps(dict(
        names=NAMES, fill=fill, outline=outline, symbols=rows, rgb555=colors,
        iconWidth=WIDTH, iconHeight=HEIGHT, chipWidth=CHIP, lean=LEAN,
        stackDx=-4, stackDy=7, stackTop=16, monoDx=2, monoTop=19,
        backgroundWidth=BACK_WIDTH, variant='chips'), indent=2) + '\n')
    redux = HERE / 'build/redux-fixtures/build'
    if all((redux / f'W2-resource-{m}.bin').exists() for m in (438, 435, 444, 441)):
        (HERE / 'redux-background-chips.h').write_text(background_table(
            {m: (redux / f'W2-resource-{m}.bin').read_bytes() for m in (438, 435, 444, 441)}, f'// White 2 Redux: checked x=0..{BACK_WIDTH - 1}, y={BACK_TOP}..{BACK_TOP + BACK_HEIGHT - 1} panel samples.'))


if __name__ == '__main__':
    main()
