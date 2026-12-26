"""Run each generated Thumb hook with native service stand-ins."""

import json
from pathlib import Path
from struct import pack

from unicorn import Uc, UC_ARCH_ARM, UC_HOOK_CODE, UC_MODE_THUMB
from unicorn.arm_const import (
    UC_ARM_REG_LR, UC_ARM_REG_PC, UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2,
    UC_ARM_REG_R4, UC_ARM_REG_R7, UC_ARM_REG_SP,
)

from build import GAMES

CODE, RETURN, DATA = 0x02300000, 0x02301000, 0x02310000
POKEMON, PERSONAL, ENCOUNTER, STACK = (DATA + offset for offset in (0, 0x100, 0x200, 0xFF0 - 0x20))


def check(game, runtime, chance, ability, forced, roll, expected):
    _, _, overlay, _, _, _, recalc, setter = GAMES[game]
    sequel = overlay == 36
    rng = 0x2005784 if sequel else 0x2005728
    emu = Uc(UC_ARCH_ARM, UC_MODE_THUMB)
    for page in {CODE, RETURN, DATA, rng & ~0xFFF, recalc & ~0xFFF, setter & ~0xFFF}:
        emu.mem_map(page, 0x1000)
    emu.mem_write(CODE, bytes.fromhex(runtime["codeHex"]))
    emu.mem_write(PERSONAL + 0x1A, bytes([ability]))
    emu.mem_write(PERSONAL + (0x3F if sequel else 0x3B), bytes([chance]))
    emu.mem_write(ENCOUNTER, pack("<H6B", 479, 0, 0, 32, 2, 0, forced))
    emu.mem_write(STACK + 0x18, pack("<I", PERSONAL if sequel else 0))
    emu.reg_write(UC_ARM_REG_R7, 0 if sequel else PERSONAL)
    emu.reg_write(UC_ARM_REG_R4, ENCOUNTER)
    emu.reg_write(UC_ARM_REG_SP, STACK)
    emu.reg_write(UC_ARM_REG_R0, POKEMON)
    emu.reg_write(UC_ARM_REG_LR, RETURN | 1)
    calls = []

    def intercept(cpu, address, _size, _data):
        r0 = cpu.reg_read(UC_ARM_REG_R0)
        if address == rng:
            assert r0 == 100
            calls.append("roll")
            cpu.reg_write(UC_ARM_REG_R0, roll)
        elif address == setter:
            assert (r0, cpu.reg_read(UC_ARM_REG_R1), cpu.reg_read(UC_ARM_REG_R2)) == (POKEMON, 479, 2)
            calls.append("hidden")
        elif address == recalc:
            assert r0 == POKEMON
            calls.append("stats")
        else:
            return
        cpu.reg_write(UC_ARM_REG_PC, cpu.reg_read(UC_ARM_REG_LR))

    emu.hook_add(UC_HOOK_CODE, intercept)
    emu.emu_start((CODE + runtime["entry"]) | 1, RETURN, count=200)
    assert calls == [*expected, "stats"], (game, chance, ability, forced, roll, calls)
    assert emu.reg_read(UC_ARM_REG_PC) == RETURN
    assert emu.reg_read(UC_ARM_REG_SP) == STACK
    assert emu.reg_read(UC_ARM_REG_R4) == ENCOUNTER
    assert emu.reg_read(UC_ARM_REG_R7) == (0 if sequel else PERSONAL)


for game, runtime in json.loads(Path(__file__).with_name("runtimes.json").read_text()).items():
    check(game, runtime, 0, 26, 0, 0, [])
    check(game, runtime, 100, 26, 0, 99, ["hidden"])
    check(game, runtime, 30, 26, 0, 29, ["roll", "hidden"])
    check(game, runtime, 30, 26, 0, 30, ["roll"])
    check(game, runtime, 30, 26, 1, 0, [])
    check(game, runtime, 100, 0, 0, 0, [])
    check(game, runtime, 101, 26, 0, 0, [])
    print(f"{game}: 7 Thumb cases passed")
