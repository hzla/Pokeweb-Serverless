"""Build the BW2 guided particle draw hook and its WebAssembly counterpart."""
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "runtime/item-expansion"))
import build as items
sys.path.insert(0, str(ROOT / "runtime/mega-evolution"))
from particle_math import write_particle_tables

ASSETS = ROOT / "src/assets/codeinjection"
CFLAGS = ["-std=gnu11", "-ffreestanding", "-fno-builtin", "-fwrapv", "-Wall", "-Wextra", "-Werror"]
OUT = HERE / "build"


def build_game(game, cfg, shell):
    symbols = items.Symbols(cfg["pokebw2"])
    binaries = items.Binaries(cfg)
    def address(name):
        return symbols.get("ARM9", name)[0]
    draw = address("SPLManager_Draw")
    site = address("Particle_DrawSystem") + 0x68
    call = binaries.read("ARM9", site, 4)
    if call != bytes.fromhex("00f030ee") or draw != site + 4 + 0xc60:
        raise ValueError("Unexpected SPL draw call")
    hook = items.hook_name("THUMB_BRANCH_LINK", "ARM9", site)
    directory = (OUT if shell else OUT/"base") / game
    directory.mkdir(exist_ok=True, parents=True)
    trig = address("FX_SinCosTable_")
    (directory/"addresses.h").write_text(f"#define DRAW_HOOK {hook}\n#define DRAW 0x{draw:08x}u\n"
                                          f"#define TRIG ((const short *)0x{trig:08x}u)\n")
    obj = directory/"orbit.o"
    variants = [] if shell else ["-DGUIDED_BASE_ONLY"]
    items.run(items.tool("arm-none-eabi-gcc"), *CFLAGS, *variants, "-Os", "-fno-jump-tables", "-mcpu=arm946e-s", "-mthumb", "-I", directory,
              "-I", OUT, "-c", HERE/"orbit.c", "-o", obj)
    name = f"GuidedParticles{game}"
    dll, dump = items.link_dll(directory, name, [obj], [hook], symbols, ["ARM9"], game, 1, ["ARM9"])
    info = items.describe(dll, dump, [], None)
    if len(info["targets"]) != 1 or int(info["targets"][0]["address"], 16) != site:
        raise ValueError("Unexpected draw hook relocation")
    folder = ASSETS/"shell" if shell else ASSETS
    folder.mkdir(exist_ok=True)
    (folder/dll.name).write_bytes(dll.read_bytes())
    return {"idCode": cfg["idCode"], "fileName": dll.name, "sha256": hashlib.sha256(dll.read_bytes()).hexdigest(),
            "site": site, "bytes": call.hex()}


def main():
    OUT.mkdir(exist_ok=True)
    with (OUT/"tables.h").open("w") as table:
        print("static const struct { u16 angle, length; } bearing[129] = {", file=table)
        for i in range(129):
            print(f"    {{{round(math.atan(i/128)*65536/math.tau)}, {round(math.hypot(1,i/128)*2458)}}},", file=table)
        print("};", file=table)
    with (OUT/"particle_constants.h").open("w") as table:
        write_particle_tables(table)
    wasm = ASSETS/"guidedParticles.wasm"
    subprocess.run([os.environ.get("WASM_CC", "clang"), "--target=wasm32", *CFLAGS, "-Oz", "-nostdlib", "-I", OUT,
                    "-Wl,--no-entry,--export=trig_table,--export=resource,--export=view,--export=guide,--export=formation,--export=shell,--strip-all",
                    str(HERE/"orbit.c"), "-o", wasm], check=True)
    wasm.chmod(0o644)
    games = json.loads((ROOT/"runtime/item-expansion/games.json").read_text())["games"]
    manifest = {}
    for game, cfg in games.items():
        base = build_game(game, cfg, False)
        extended = build_game(game, cfg, True)
        manifest[game] = {**base, "shellSha256": extended["sha256"]}
    (ASSETS/"guidedParticles.json").write_text(json.dumps(manifest, indent=2)+"\n")


if __name__ == "__main__":
    main()
