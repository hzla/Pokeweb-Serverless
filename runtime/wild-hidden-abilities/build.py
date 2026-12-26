"""Build the Thumb hooks and capture their compatibility signatures from US revision-0 ROMs."""

import json
import os
from pathlib import Path
import struct
import subprocess
import tempfile

from ndspy.codeCompression import decompress
from ndspy.rom import NintendoDSRom

HERE = Path(__file__).resolve().parent
PREFIX = os.environ.get("ARM_TOOLCHAIN_PREFIX", "arm-none-eabi-")
# Overlay, wild constructor, caller, stats call, stats function, hidden ability setter.
GAMES = {
    "B": ("IRBO", "cleanblack.nds", 21, 0x21A96B8, 0x21AA4D8, 0x21A976E, 0x20185C4, 0x2018A00),
    "W": ("IRAO", "cleanwhite.nds", 21, 0x21A96D8, 0x21AA4F8, 0x21A978E, 0x20185E0, 0x2018A1C),
    "B2": ("IREO", "cleanblack2.nds", 36, 0x21A0DC0, 0x21A1C1C, 0x21A0EB8, 0x201D5F4, 0x201DA94),
    "W2": ("IRDO", "cleanwhite2.nds", 36, 0x21A0E00, 0x21A1C5C, 0x21A0EF8, 0x201D620, 0x201DAC0),
}


def run(tool, *args):
    return subprocess.check_output([PREFIX + tool, *map(str, args)], text=True)


def thumb_call_target(data, address):
    first, second = struct.unpack("<HH", data)
    assert first & 0xF800 == 0xF000 and second & 0xF800 == 0xF800
    displacement = ((first & 0x7FF) << 12) | ((second & 0x7FF) << 1)
    return address + 4 + displacement - (0x800000 if displacement & 0x400000 else 0)


def build(work, game, profile):
    id_code, filename, overlay_id, constructor, caller, hook, recalc, setter = profile
    rom_dir = Path(os.environ.get("WILD_ABILITY_ROM_DIR", HERE.parents[2]))
    rom = NintendoDSRom.fromFile(rom_dir / filename)
    assert rom.idCode == id_code.encode() and rom.version == 0
    overlay = rom.loadArm9Overlays([overlay_id])[overlay_id]
    arm9 = decompress(rom.arm9)
    sequel = overlay_id == 36
    rng = 0x2005784 if sequel else 0x2005728
    chance_offset = 0x3F if sequel else 0x3B

    def signature(module, address, size):
        data, base = (arm9, rom.arm9RamAddress) if module == "ARM9" else (overlay.data, overlay.ramAddress)
        offset = address - base
        assert 0 <= offset <= len(data) - size
        return {"module": module, "address": address, "hex": data[offset:offset + size].hex()}

    segment = str(overlay_id)
    assert thumb_call_target(bytes.fromhex(signature(segment, caller, 4)["hex"]), caller) == constructor
    assert thumb_call_target(bytes.fromhex(signature(segment, hook, 4)["hex"]), hook) == recalc
    signatures = [
        signature(segment, constructor, 0x16),  # Prologue and form-resolved personal load.
        signature(segment, constructor + (0x86 if sequel else 0x44), 0x10),  # Forced ability.
        signature(segment, hook - 2, 14),  # Stats call, personal free, and epilogue.
        signature(segment, caller, 4),
        *(signature("ARM9", address, 8) for address in (rng, setter, recalc)),
    ]

    elf = work / f"{game}.elf"
    binary = work / f"{game}.bin"
    run("gcc", "-mthumb", "-mcpu=arm946e-s", "-Os", "-ffreestanding", "-fno-builtin",
        "-Wall", "-Wextra", "-Werror", "-nostdlib", "-Wl,-Ttext=0,-e,WildHiddenAbilityHook",
        f"-DCHANCE_OFFSET={chance_offset}", f"-DRANDOM_BELOW={rng}", f"-DSET_HIDDEN_ABILITY={setter}",
        f"-DRECALCULATE_STATS={recalc}", HERE / "runtime.c", "-o", elf)
    run("objcopy", "-O", "binary", "-j", ".text", elf, binary)
    entry = next(int(line.split()[0], 16) for line in run("nm", "--defined-only", elf).splitlines()
                 if line.endswith(" WildHiddenAbilityHook"))
    return {"idCode": id_code, "overlay": overlay_id, "hook": hook, "entry": entry,
            "codeHex": binary.read_bytes().hex(), "signatures": signatures}


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="wild-hidden-abilities-") as tmp:
        runtimes = {game: build(Path(tmp), game, profile) for game, profile in GAMES.items()}
    HERE.joinpath("runtimes.json").write_text(json.dumps(runtimes, indent=2) + "\n")
