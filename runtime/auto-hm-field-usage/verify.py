"""Run the packaged ARM9 code with native services replaced by test callbacks."""

import json
from pathlib import Path
import struct
import sys

from unicorn import UC_ARCH_ARM, UC_HOOK_CODE, UC_MODE_THUMB, Uc
from unicorn.arm_const import (
    UC_ARM_REG_LR, UC_ARM_REG_PC, UC_ARM_REG_R0, UC_ARM_REG_R1,
    UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_SP,
)
from unicorn.arm_const import UC_CPU_ARM_946

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "following-pokemon"))
from verify_packaged import module_exports, relocate, symbol_hash

BASE, STOP, STACK = 0x02300000, 0x02008000, 0x023f0000
PARTY, BAG, VM, ENV, RESULT = (0x02200000 + n * 0x100 for n in range(5))
WORK, PARAM, MENU, ITEMS, STRING = (0x02201000 + n * 0x1000 for n in range(5))
DATA_REGS = (UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3)
MOVES = [15, 19, 57, 70, 127, 291]
RETURN_MODES = [11, 15, 12, 14, 13, 21]
FIELD, CHOICE = 0x100, 0x101
EVOLVE, RELEARN, LEARNSET = 11, 7, 0x4c53


def verify(game, profile):
    layout = profile["layout"]
    dll = HERE.parents[1] / "src/assets/codeinjection" / f"AutoHmFieldUsage{game}.dll"
    cpu = Uc(UC_ARCH_ARM, UC_MODE_THUMB)
    cpu.ctl_set_cpu_model(UC_CPU_ARM_946)
    cpu.mem_map(0x02000000, 0x400000)
    cpu.mem_write(BASE, bytes(relocate(dll, BASE)))
    exports = module_exports(dll, BASE)
    bindings = {int(binding["address"], 16) & ~1: name for name, binding in profile["bindings"].items()}
    owned, blocked = set(), set()
    learned = [[15, 249, 0, 0], [0] * 4, [0] * 4, [0] * 4]
    compatible = [set(range(95, 101)), set(), set(range(95, 101)), set(range(95, 101))]
    native_choices = []
    closed = []
    opened = []
    freed = []
    slot_reads = []
    move = 0

    def word(at, size=4):
        return int.from_bytes(cpu.mem_read(at, size), "little")

    def put(at, value, size=4):
        cpu.mem_write(at, value.to_bytes(size, "little"))

    def spy(uc, pc, _size, _context):
        name = bindings.get(pc)
        if not name:
            return
        r0, r1, r2, r3 = (uc.reg_read(reg) for reg in DATA_REGS)
        assert uc.reg_read(UC_ARM_REG_SP) % 8 == 0
        result = 0
        if name == "GET_PARTY":
            assert r0 == ENV
            result = PARTY
        elif name == "GET_BAG":
            assert r0 == ENV
            result = BAG
        elif name == "HAS_ITEM":
            assert r0 == BAG and r2 == 1 and r3 in (4, 7)
            result = r1 in owned
        elif name == "MACHINE_BIT":
            result = 95 + r0 - 420
        elif name == "PARTY_COUNT":
            assert r0 == PARTY
            result = len(learned)
        elif name == "PARTY_MEMBER":
            assert r0 == PARTY
            slot_reads.append(r1)
            result = PARTY + r1 + 1
        elif name == "MON_PARAM":
            slot = r0 - PARTY - 1
            result = slot == 0 if r1 == 0x4c else learned[slot][r1 - 0x36]
        elif name == "CAN_LEARN":
            result = r1 in compatible[r0 - PARTY - 1]
        elif name == "SCRIPT_GAME":
            assert r0 == ENV
            result = ENV
        elif name == "SCRIPT_OUT":
            assert (r0, r1) == (VM, ENV)
            result = RESULT
        elif name == "SCRIPT_VALUE":
            assert (r0, r1) == (VM, ENV)
            result = move
        elif name == "CHECK_FIELD":
            assert r1 == PARAM + layout["PARAM_ACTION"]
            result = r0 in blocked
        elif name == "SET_ITEMS":
            assert (r0, r1) == (WORK, MENU)
            items = [6] if word(r2) == 6 else [0, 16, 3, 4, 6]
            if word(r2 + 16) == EVOLVE and word(r2) != 6:
                items = [0, 1, 3, 4, EVOLVE, RELEARN, LEARNSET, 6]
            elif learned[1] == [148, 100, 91, 230] and word(r2) != 6:
                items = [0, 16, 17, 18, 19, 3, 4, 6]
            put(MENU, len(items), 1)
            for index, item in enumerate(items):
                put(MENU + 2 + index * 2, item, 2)
                put(MENU + 20 + index * 12, STRING + index * 64)
                label = "Learnset" if item == LEARNSET else str(item)
                put(STRING + index * 64 + 2, len(label), 2)
                cpu.mem_write(STRING + index * 64 + 8, (label + "\uffff").encode("utf-16le"))
        elif name == "STRING_CREATE":
            assert r1 == 7
            result = STRING + 0x400
        elif name == "STRING_FREE":
            freed.append(r0)
        elif name == "LOAD_MSG":
            assert (r0, r1, r2, r3) == (0, 2, layout["MOVE_NAMES_BANK"], 7)
            result = STRING + 0x500
        elif name == "LOAD_STRING":
            assert r0 == STRING + 0x500 and r1 in MOVES
            result = STRING + r1
        elif name == "FREE_MSG":
            assert r0 == STRING + 0x500
        elif name == "DIM_MENU":
            assert r0 == WORK
        elif name == "OPEN_MENU":
            assert (r0, r1) == (WORK, MENU)
            opened.append(word(r2))
        elif name == "UPDATE_MENU":
            assert r0 == WORK
            if word(WORK + layout["WORK_MENU_STATE"], 1) == 2:
                native_choices.append(word(WORK + layout["WORK_CHOICE"]))
        elif name == "CLOSE_MENU":
            assert r0 == WORK
            closed.append(word(WORK + layout["WORK_CHOICE"]))
        else:
            raise AssertionError(name)
        uc.reg_write(UC_ARM_REG_R0, int(result))
        uc.reg_write(UC_ARM_REG_PC, uc.reg_read(UC_ARM_REG_LR))

    cpu.hook_add(UC_HOOK_CODE, spy)

    def call(kind, *args):
        hook = profile["hooks"][kind + "_HOOK"]
        name = "_".join(hook[key] for key in ("type", "segment", "address"))
        for register, value in zip(DATA_REGS, (*args, 0, 0, 0, 0)):
            cpu.reg_write(register, value)
        cpu.reg_write(UC_ARM_REG_SP, STACK)
        cpu.reg_write(UC_ARM_REG_LR, STOP | 1)
        cpu.emu_start(exports[symbol_hash(name)], STOP, count=100000)
        assert cpu.reg_read(UC_ARM_REG_PC) == STOP
        assert cpu.reg_read(UC_ARM_REG_SP) == STACK
        return cpu.reg_read(UC_ARM_REG_R0)

    for index, move in enumerate(MOVES):
        owned.clear()
        assert call("TERRAIN", ENV, move) == 6
        owned.add(420 + index)
        slot_reads.clear()
        assert call("TERRAIN", ENV, move) == 2 and slot_reads == [0, 1, 2]
        assert call("SCRIPT", VM, ENV) == 0 and word(RESULT, 2) == 2
        compatible[1].add(95 + index)
        assert call("TERRAIN", ENV, move) == 1
        compatible[1].clear()
    move = 249
    assert call("SCRIPT", VM, ENV) == 0 and word(RESULT, 2) == 6
    learned[3][0] = 249
    assert call("SCRIPT", VM, ENV) == 0 and word(RESULT, 2) == 3

    put(WORK, 7, 2)
    put(WORK + layout["WORK_PARAM"], PARAM)
    put(WORK + layout["WORK_MENU"], MENU)
    put(PARAM, PARTY)
    put(PARAM + 4, BAG)
    put(PARAM + layout["PARAM_ACTION"] + 8, ENV)
    cpu.mem_write(ITEMS, struct.pack("<6I", 0, 1, 3, 4, 6, 16))
    learned[1][0] = 15
    owned.update(range(420, 426))

    def select_slot(slot):
        put(WORK + layout["WORK_SLOT"], slot)
        put(WORK + layout["WORK_MON"], PARTY + slot + 1)

    def choose(choice, state=2):
        put(WORK + layout["WORK_CHOICE"], choice)
        put(WORK + layout["WORK_MENU_STATE"], state, 1)
        call("CHOOSE", WORK)

    def menu_items(submenu=False):
        put(ITEMS, FIELD if submenu else 0)
        call("SET_ITEMS", WORK, MENU, ITEMS)
        return [word(MENU + 2 + i * 2, 2) for i in range(word(MENU, 1))]

    # Selecting an incompatible Pokémon must hide a usable party-wide Fly.
    select_slot(1)
    assert menu_items() == [0, 3, 4, 6] and freed == [STRING + 64]
    assert menu_items(submenu=True) == [6]
    choose(CHOICE + 1)
    assert native_choices == [6] and word(PARAM + layout["PARAM_RESULT"]) == 0

    # A Pokémon that can use a different HM must only list its own choices.
    compatible[1].add(95)
    assert menu_items() == [0, FIELD, 3, 4, 6]
    assert cpu.mem_read(STRING + 0x408, 20).decode("utf-16le") == "Field HMs\uffff"
    assert menu_items(submenu=True) == [CHOICE, 6]
    compatible[1].clear()

    # A menu choice uses the selected Pokémon even with an earlier compatible slot.
    select_slot(3)
    assert CHOICE + 1 in menu_items(submenu=True)
    choose(FIELD)
    assert opened == [FIELD] and closed == [FIELD]
    for index, move in enumerate(MOVES):
        slot_reads.clear()
        choose(CHOICE + index)
        assert word(PARAM + layout["PARAM_INDEX"]) == 3
        assert word(PARAM + layout["PARAM_RESULT"]) == RETURN_MODES[index]
        assert closed[-1] == CHOICE + index
        assert not slot_reads
        assert call("TERRAIN", ENV, move) == 2
        assert call("SCRIPT", VM, ENV) == 0 and word(RESULT, 2) == 2
    blocked.add(4)
    choose(CHOICE + 1)
    assert native_choices == [6, 6]
    blocked.clear()
    select_slot(1)
    compatible[1].update(range(95, 101))
    learned[1] = [148, 100, 91, 230]
    items = menu_items()
    assert len(items) == 8 and items[1] == FIELD and 19 not in items
    assert menu_items(submenu=True) == [*range(CHOICE, CHOICE + 6), 19, 6]
    choose(19)
    assert native_choices[-1] == 19
    choose(FIELD, state=1)
    assert opened == [FIELD]
    cpu.mem_write(ITEMS, struct.pack("<8I", 0, 1, 3, 4, EVOLVE, RELEARN, 6, 16))
    assert menu_items() == [0, FIELD, 1, 3, 4, EVOLVE, RELEARN, 6]
    assert menu_items(submenu=True) == [*range(CHOICE, CHOICE + 6), LEARNSET, 6]
    assert cpu.mem_read(STRING + 0x408, 18).decode("utf-16le") == "Learnset\uffff"
    for command in [EVOLVE, RELEARN, LEARNSET]:
        choose(command)
        assert native_choices[-1] == command

    print(f"{game}: owned HMs use the selected menu slot or first compatible overworld slot")


if __name__ == "__main__":
    for game, profile in json.loads((HERE / "games.json").read_text())["games"].items():
        verify(game, profile)
