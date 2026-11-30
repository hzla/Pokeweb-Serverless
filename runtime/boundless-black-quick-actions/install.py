"""Install the Party and C-Gear quick actions on the supported Boundless Black ROM."""

import argparse
from base64 import b64encode
from hashlib import sha256
import json
import mmap
import os
from pathlib import Path
import runpy
import shutil
import struct
import subprocess
from tempfile import TemporaryDirectory

import ndspy.codeCompression
import ndspy.fnt
import ndspy.narc
from ndspy._common import crc16
from elftools.elf.elffile import ELFFile


RUNTIME = Path(__file__).resolve().parents[1]
ASSETS = RUNTIME.parent / "src/assets/codeinjection"
ARM9_BASE = 0x02004000
MODULE_PARAMS = 0xFB0
AUTOLOAD_TABLE = 0xC36E4
# Align the injection after the enlarged native autoload payload.
GEAR_START = 0x0221F1C0
GEAR_END = 0x02221C80
PARTY_START = 0x02232080
PARTY_END = 0x02234100
ARENA_LO_LITERAL = 0x773F0
ARM9_HASH = "5ec34d9a9b99c290e1778e353d980d600c2a83ec91c55427a55c0e8b693dfa87"
OVERLAY_HASHES = {
    12: "1bc3025fcc751b972ec8eb0bdf8d71ee2f317127af1d1cc6236fd7e59a58baec",
    36: "fbd51a8c14bdf60d8b9727482ea5184fa9301cfe6f2dee0cdc7214906edfccb0",
    79: "973f65187b3c9f60dff0df31fd96dfcee1baaeb57b510df0c22f3fddfd7d7ad2",
    165: "12291bf6e08ac6d11d25874ec13e096361e0278058eed3b43d6ce9ff17365cdd",
}
GEAR_CALLS = {
    "QaInput", "QaButtonHit", "QaGearUnit", "QaGearEnd", "QaRepelStep", "QaRepelDepleted",
}
GEAR_WORDS = {
    "QaCGearInit", "QaCGearUpdate", "QaCGearEvent", "QaCGearExit", "QaTownMapReturn",
}
BOUNDLESS_REPEL_HOOK = 0x01FFFCC4
# Boundless dispatches through its own copies of both powered C-Gear rows.
GEAR_CALLBACKS = [
    ("QaCGearInit", 0xB1A20, 0x02198525), ("QaCGearResumeInit", 0xB1B00, 0x0219858D),
    ("QaCGearUpdate", 0xB1A24, 0x0219861D), ("QaCGearUpdate", 0xB1B04, 0x0219861D),
    ("QaCGearEvent", 0xB1A2C, 0x02198675), ("QaCGearEvent", 0xB1B0C, 0x02198675),
    ("QaCGearExit", 0xB1A30, 0x021985FD), ("QaCGearExit", 0xB1B10, 0x021985FD),
]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def word(data, offset):
    return struct.unpack_from("<I", data, offset)[0]


def put(data, offset, value):
    struct.pack_into("<I", data, offset, value)


def align(value, alignment):
    return (value + alignment - 1) & -alignment


def fnv(data):
    value = 0x811C9DC5
    for byte in data:
        value = ((value ^ byte) * 0x1000193) & 0xFFFFFFFF
    return value


def decompress(data):
    # Boundless Black's BLZ packer also allows zero bytes in the footer padding.
    header_length = word(data, len(data) - 8) >> 24
    start = len(data) - header_length
    require(8 <= header_length <= len(data), "Invalid BLZ footer.")
    require(all(byte in (0, 255) for byte in data[start:-8]), "Invalid BLZ padding.")
    return ndspy.codeCompression.decompress(data[:start] + b"\xff" * (header_length - 8) + data[-8:])


def thumb_call(site, target):
    distance = (target & ~1) - (site + 4)
    require(-0x400000 <= distance < 0x400000 and distance % 2 == 0, "Thumb BL is out of range.")
    return struct.pack("<HH", 0xF000 | ((distance >> 12) & 0x7FF), 0xF800 | ((distance >> 1) & 0x7FF))


def compile_runtime(directory, profile, sources, roots, stubs, base, limit, compiler):
    flags = [
        "-mthumb", "-march=armv5t", "-mlong-calls", "-std=c++17", "-Os",
        "-ffunction-sections", "-fdata-sections", "-ffreestanding", "-fno-builtin",
        "-fno-exceptions", "-fno-rtti", "-fno-unwind-tables", "-fno-asynchronous-unwind-tables",
        "-fno-jump-tables", "-DGAME_B2", "-DBOUNDLESS_BLACK", "-I", str(directory),
        f"-ffile-prefix-map={RUNTIME.parent}=.", f"-ffile-prefix-map={directory}=.",
    ]
    asm = [".syntax unified", ".thumb"]
    for name, prep in sorted(stubs.items()):
        label = f"{name}Entry"
        asm.extend([
            f'.section .text.{label}, "ax"', ".balign 4", f".global {label}", ".thumb_func",
            f"{label}:", prep, "push {r3}", "ldr r3, 1f", "mov ip, r3", "pop {r3}",
            "bx ip", ".balign 4", f"1: .word {name}",
        ])
    assembly = directory / f"{profile}.s"
    assembly.write_text("\n".join(asm) + "\n")
    entry_points = sorted(roots | {f"{name}Entry" for name in stubs})
    layout = directory / f"{profile}.ld"
    layout.write_text(f"""
SECTIONS {{
    . = {base:#x};
    .payload : {{ *(.text*) *(.rodata*) *(.data*) . = ALIGN(4); }}
    .bss (NOLOAD) : {{ *(.bss*) *(COMMON) . = ALIGN(4); }}
    /DISCARD/ : {{ *(.ARM.exidx*) *(.ARM.extab*) }}
}}
""")
    output = directory / f"{profile}.elf"
    subprocess.run([
        compiler, *flags, "-nostdlib", "-Wl,--gc-sections,--no-warn-rwx-segments",
        "-T", layout, *[f"-Wl,-u,{name}" for name in entry_points],
        *sources, assembly, "-lgcc", "-o", output,
    ], check=True)
    with output.open("rb") as file:
        elf = ELFFile(file)
        payload = elf.get_section_by_name(".payload").data()
        bss = elf.get_section_by_name(".bss")
        symbols = elf.get_section_by_name(".symtab")
        entries = {name: symbols.get_symbol_by_name(name)[0]["st_value"] for name in entry_points}
        bss_base, bss_size = bss["sh_addr"], bss["sh_size"]
    require(bss_base == base + len(payload) and bss_base + bss_size <= limit,
            f"The {profile} build exceeds its reserved RAM.")
    require(all(base <= entry < bss_base and entry & 1 for entry in entries.values()),
            f"The {profile} hooks must be Thumb entry points in the payload.")
    return payload, (base, len(payload), bss_base, bss_size), entries


def build_arm9(arm9, overlays, directory, compiler, recipes=None):
    party = runpy.run_path(str(RUNTIME / "party-quick-actions/build.py"))
    gear = runpy.run_path(str(RUNTIME / "cgear-quick-actions/build.py"))
    addresses = [
        f"case {address:#x}: return {address - (44 if address >= 0x20191D8 else 0):#x};"
        for address in sorted(set(gear["APIS"]))
    ]
    (directory / "profiles.generated.h").write_text(
        "#pragma once\ninline u32 nativeAddress(u32 address) {\nswitch (address) {\n"
        + "\n".join(addresses)
        + "\ncase 0x214197c: return 0x214193c;\ndefault: __builtin_trap();\n}\n}\n"
        "inline u32 overlayAddress(u32 address) { return address - 0x40; }\n"
    )
    (directory / "pc.generated.h").write_text(
        "#pragma once\nconstexpr u32 PC_SCRIPT_SIZE = 1632, PC_SCRIPT_HASH = 0x71419fa9;\n"
    )
    party_calls = [(name, module, site - 64, 0x022003AC if name == "PaSubtract" else
                    target - (64 if target >= 0x2150000 else 44))
                   for name, module, site, target in party["CALLS"]]
    party_calls.append(("PaCandyRemaining", 165, 0x0219DE26, 0x0219E634))
    party_words = [(name, 12, site - 64, expected - 64) for name, site, expected in party["WORDS"]]
    party_words.extend([
        ("PaFieldRequest", 12, 0x0216CBA0, 0x0215B7D9),
        ("PaSummaryReturn", 12, 0x0216CC4C, 0x0215BCF1),
    ])
    gear_calls = [
        (name, module, site - 64, BOUNDLESS_REPEL_HOOK if name == "QaRepelDepleted" else
         target - (64 if target >= 0x2150000 else 44 if target >= 0x20191D8 else 0))
        for name, module, site, target, _ in gear["CALLS"] if name in GEAR_CALLS
    ]
    gear_stubs = {name: prep for name, _, _, _, prep in gear["CALLS"] if name in GEAR_CALLS and prep}
    gear_words = [(name, module, site - (52 if module == 36 else 64), expected - 64)
                  for name, module, site, expected in gear["WORDS"] if name in GEAR_WORDS]

    table = arm9[AUTOLOAD_TABLE:]
    require(len(table) == 6 * 16 and word(arm9, MODULE_PARAMS) == ARM9_BASE + AUTOLOAD_TABLE
            and word(arm9, ARENA_LO_LITERAL) == PARTY_START, "Unexpected ARM9 memory map.")
    for name, start, limit in [("C-Gear", GEAR_START, GEAR_END), ("Party", PARTY_START, PARTY_END)]:
        require(all(dest + size + bss <= start or dest >= limit
                    for dest, size, _, bss in struct.iter_unpack("<4I", table)),
                f"The {name} payload overlaps a native ARM9 segment.")
    code = bytearray(arm9[:AUTOLOAD_TABLE])
    rows = bytearray(table)
    for name, source, extra, calls, words, stubs, start, limit in [
        ("gear", "cgear-quick-actions/quick_actions.cpp", ["learnset-viewer/memory.cpp"],
         gear_calls, gear_words, gear_stubs, GEAR_START, GEAR_END),
        ("party", "party-quick-actions/party_tools.cpp", [],
         party_calls, party_words, {}, PARTY_START, PARTY_END),
    ]:
        roots = {hook for hook, _, _, _ in calls + words}
        if name == "gear":
            roots.update(hook for hook, _, _ in GEAR_CALLBACKS)
        payload, row, entries = compile_runtime(
            directory, name, [RUNTIME / path for path in [source, *extra]],
            roots, stubs, start, limit, compiler,
        )
        code.extend(payload)
        # Startup clears BSS immediately after the copied bytes. The third
        # autoload word points to an optional initializer list.
        rows.extend(struct.pack("<4I", row[0], row[1], 0, row[3]))
        print(f"{name} native footprint: {row[1] + row[3]} bytes")
        edits = []
        for hook, module, site, expected in calls + words:
            base, overlay = overlays[module]
            call = (hook, module, site, expected) in calls
            expected_bytes = thumb_call(site, expected) if call else struct.pack("<I", expected)
            require(overlay[site - base:site - base + 4] == expected_bytes,
                    f"The Boundless Black {hook} site differs at {site:#010x}.")
            target = entries[f"{hook}Entry" if hook in stubs else hook]
            replacement = thumb_call(site, target) if call else struct.pack("<I", target)
            overlay[site - base:site - base + 4] = replacement
            edits.append([module, site - base, word(expected_bytes, 0), word(replacement, 0)])
        if name == "gear":
            for hook, offset, expected in GEAR_CALLBACKS:
                require(word(code, offset) == expected, f"Unsupported Boundless Black {hook} callback.")
                put(code, offset, entries[hook])
                edits.append(["arm9", offset, expected, entries[hook]])
        else:
            put(code, ARENA_LO_LITERAL, align(row[2] + row[3], 32))
        if recipes is not None:
            archive = gear_archive() if name == "gear" else party_archive()
            recipes[name] = {
                "code": b64encode(payload).decode("ascii"),
                "bss": row[3],
                "edits": edits,
                "archive": b64encode(archive).decode("ascii"),
            }
    put(code, MODULE_PARAMS, ARM9_BASE + len(code))
    put(code, MODULE_PARAMS + 4, ARM9_BASE + len(code) + len(rows))
    return code + rows


def gear_archive():
    original = ndspy.narc.NARC.fromFile(ASSETS / "cgearQuickActions.narc")
    original.files = original.files[:13]
    config = bytearray(original.files[0])
    require(config[20] == 6, "The C-Gear base asset must contain the six default actions.")
    config[21:24] = b"\0" * 3
    # Clear the PC visibility flag and the music, save and dial configuration.
    pc_button = 32 + 16
    config[pc_button + 3] = 0
    config[pc_button + 8:pc_button + 10] = b"\0\0"
    struct.pack_into("<H", config, 4, 6)
    config[45:48] = b"\0" * 3
    put(config, 28, fnv(config[:28] + config[32:]))
    original.files[0] = config
    return original.save()


def party_archive():
    archive = ndspy.narc.NARC.fromFile(ASSETS / "partyQuickActions.narc")
    magic = 0x51415050
    archive.files[0] = struct.pack("<5I", magic, 1, 20, 1, magic ^ 1)
    return archive.save()


def pack_gear_graphics(data, directory):
    repo = RUNTIME.parent
    source, output = directory / "cgear.narc", directory / "cgear-packed.narc"
    source.write_bytes(data)
    subprocess.run([
        repo / "node_modules/.bin/vite-node", Path(__file__).with_name("pack-cgear.ts"), source, output,
    ], cwd=repo, check=True)
    return output.read_bytes()


def install(source, output, compiler, web_bundle=False):
    require(not output.exists() and not output.is_symlink(), "Choose a new output ROM path.")
    with source.open("rb") as file, mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as rom:
        header = bytearray(rom[:0x160])
        require(header[12:16] == b"IMWE", "Expected the supported Boundless Black ROM.")
        arm9_at, _, arm9_base, arm9_size = struct.unpack_from("<4I", header, 0x20)
        packed_arm9 = rom[arm9_at:arm9_at + arm9_size]
        require(arm9_base == ARM9_BASE and sha256(packed_arm9).hexdigest() == ARM9_HASH,
                "This Boundless Black ARM9 build is unsupported or already patched.")
        fnt_at, fnt_size, fat_at, fat_size, table_at, table_size = struct.unpack_from("<6I", header, 0x40)
        fnt = ndspy.fnt.load(rom[fnt_at:fnt_at + fnt_size])
        fat = bytearray(rom[fat_at:fat_at + fat_size])
        table = bytearray(rom[table_at:table_at + table_size])
        overlays = {}
        original_overlays = {}
        for module, digest in OVERLAY_HASHES.items():
            row = module * 32
            overlay, base, size, _, _, _, file_id, flags = struct.unpack_from("<8I", table, row)
            start, end = struct.unpack_from("<2I", fat, file_id * 8)
            packed = rom[start:end]
            require(overlay == module and flags >> 24 == 3 and sha256(packed).hexdigest() == digest,
                    f"Unsupported Boundless Black overlay {module}.")
            data = bytearray(decompress(packed))
            require(len(data) == size, f"Unexpected size for overlay {module}.")
            overlays[module] = (base, data)
            original_overlays[module] = {
                "row": list(struct.unpack_from("<8I", table, row)),
                "sha256": sha256(data).hexdigest(),
            }

        with TemporaryDirectory(prefix="boundless-actions-") as directory:
            build = Path(directory)
            recipes = {} if web_bundle else None
            arm9 = build_arm9(decompress(packed_arm9), overlays, build, compiler, recipes)
            if web_bundle:
                with output.open("x") as file:
                    json.dump({"overlays": original_overlays, "patches": recipes}, file, indent=2)
                    file.write("\n")
                return
            graphics_id = fnt.idOf("a/2/8/7")
            require(graphics_id is not None, "The native C-Gear graphics archive is missing.")
            graphics_at, graphics_end = struct.unpack_from("<2I", fat, graphics_id * 8)
            graphics = pack_gear_graphics(rom[graphics_at:graphics_end], build)
        packed_arm9 = bytearray(ndspy.codeCompression.compress(bytes(arm9), isArm9=True))
        put(arm9, MODULE_PARAMS + 0x14, ARM9_BASE + len(packed_arm9))
        put(packed_arm9, MODULE_PARAMS + 0x14, ARM9_BASE + len(packed_arm9))
        require(decompress(packed_arm9) == arm9, "Could not repack ARM9 losslessly.")

        cursor = max(word(header, 0x80), word(rom, 0x210), arm9_at + arm9_size,
                     *(end for _, end in struct.iter_unpack("<2I", fat)))
        original_end = cursor
        writes = []

        def reserve(data):
            nonlocal cursor
            start = align(cursor, 0x200)
            writes.append((start, data))
            cursor = start + len(data)
            return start

        for module, (_, overlay) in overlays.items():
            row = module * 32
            file_id = word(table, row + 24)
            # The DS decompresses overlays in place. Store the modified
            # overlays at their full RAM size and clear only the BLZ flag.
            put(table, row + 28, word(table, row + 28) & 0xFE000000)
            start = reserve(overlay)
            struct.pack_into("<2I", fat, file_id * 8, start, start + len(overlay))

        if len(graphics) <= graphics_end - graphics_at:
            writes.append((graphics_at, graphics))
        else:
            graphics_at = reserve(graphics)
        struct.pack_into("<2I", fat, graphics_id * 8, graphics_at, graphics_at + len(graphics))

        for folder, data in [
            ("party-tools", party_archive()),
            ("quick-actions", gear_archive()),
        ]:
            require(not any(name == folder for name, _ in fnt.folders), f"Existing {folder} resources.")
            fnt.folders.append((folder, ndspy.fnt.Folder(firstID=len(fat) // 8, files=["ui.narc"])))
            start = reserve(data)
            fat.extend(struct.pack("<2I", start, start + len(data)))

        put(header, 0x20, reserve(packed_arm9))
        put(header, 0x2C, len(packed_arm9))
        # Retain the locations used by the native overlay loader. The new
        # names and FAT entries fit in the existing padding.
        names = ndspy.fnt.save(fnt)
        for offset, old_size, limit, data in [
            (fnt_at, fnt_size, fat_at, names),
            (fat_at, fat_size, word(header, 0x68), fat),
        ]:
            new_end = offset + len(data)
            require(new_end <= limit and all(byte == 0xFF for byte in rom[offset + old_size:new_end]),
                    "Insufficient padding alongside the filesystem tables.")
            writes.append((offset, data))
        put(header, 0x44, len(names))
        put(header, 0x4C, len(fat))
        writes.append((table_at, table))
        used = align(cursor, 4)
        require(used <= len(rom) and all(byte in (0xFF, 0) for byte in rom[original_end:used]),
                "Insufficient ROM padding for the quick actions.")
        put(header, 0x80, used)
        # DS-mode card reads above the DSi boundary mirror a secure-area
        # sector, so the new ARM9 and NitroFS files must all precede it.
        region = align(used, 0x80000) // 0x80000
        for offset in (0x90, 0x92):
            struct.pack_into("<H", header, offset, max(region, struct.unpack_from("<H", header, offset)[0]))
        struct.pack_into("<H", header, 0x15E, crc16(header[:0x15E]))

    # Stage beside the output, then publish without replacing an existing file.
    with TemporaryDirectory(prefix=".boundless-actions-", dir=output.parent) as directory:
        stage = Path(directory) / "rom.nds"
        shutil.copyfile(source, stage)
        with stage.open("r+b") as rom:
            for offset, data in [(0, header), *writes]:
                rom.seek(offset)
                rom.write(data)
        os.link(stage, output)
    print(f"ARM9 SHA-256: {sha256(packed_arm9).hexdigest()}")
    print(f"Wrote {output}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--compiler", default="arm-none-eabi-g++")
    parser.add_argument("--web-bundle", action="store_true", help="Write the Pokeweb patch bundle as JSON.")
    args = parser.parse_args()
    try:
        install(args.source, args.output, args.compiler, args.web_bundle)
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
