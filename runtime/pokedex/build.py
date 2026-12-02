"""Build the regional completion runtime. Retail ROM inputs and tools follow item-expansion."""
import importlib.util
import json
import os
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
ITEMS_DIR = HERE.parent / "item-expansion"
sys.path.insert(0, str(ITEMS_DIR))
import build_bw1 as bw1
spec = importlib.util.spec_from_file_location("item_expansion_build", ITEMS_DIR / "build.py")
items = importlib.util.module_from_spec(spec)
spec.loader.exec_module(items)

BW1 = [
    "ZUKAN_SAVE_CountSeenRegional", "ZUKAN_SAVE_CountCaughtRegional",
    "ZUKAN_SAVE_CountSeenRegionalCounted", "ZUKAN_SAVE_CountCaughtRegionalCounted",
    "ZUKAN_SAVE_IsRegionalSeenComplete", "ZUKAN_SAVE_IsRegionalCaughtComplete",
]
BW2 = [
    "PokeDex_GetSeenNoUnova", "PokeDex_GetCaughtNoUnova",
    "PokeDex_GetSeenNoUnovaPermissive", "PokeDex_GetCaughtNoUnovaPermissive",
    "PokeDex_IsSeenAllUnova", "PokeDex_IsCompleteUnova",
]
HOOKS = ["SEEN", "CAUGHT", "SEEN_ELIGIBLE", "CAUGHT_ELIGIBLE", "SEEN_COMPLETE", "CAUGHT_COMPLETE"]
GAMES = {"B": "black", "W": "white", "B2": "black2", "W2": "white2"}


def build(game, cfg):
    is_bw1 = game in ("B", "W")
    if is_bw1:
        source = bw1.Inputs(game)
        symbols = bw1.Symbols(source, {})

        def address(name):
            return source.function(name)[1]

        binaries = source.binaries
    else:
        symbols = items.Symbols(cfg[game]["pokebw2"])
        rom = Path(os.environ.get(f"BW2_ROM_{game}", REPO.parent / f"clean{GAMES[game]}.nds"))
        binaries = bw1.bw1.RomBinaries(rom)

        def address(name):
            return symbols.get("ARM9", name)[0] & ~1

    work = HERE / "build" / game
    work.mkdir(parents=True, exist_ok=True)
    targets = [(hook, address(name)) for hook, name in zip(HOOKS, BW1 if is_bw1 else BW2)]
    names = [items.hook_name("THUMB_BRANCH", "ARM9", site) for _, site in targets]
    header = "".join(f"#define HOOK_REGIONAL_{hook} {name}\n" for (hook, _), name in zip(targets, names))
    (work / "hooks.h").write_text(header)
    obj = work / "regional.o"
    flags = ["-DPW_BW1"] if is_bw1 else []
    items.run(items.tool("arm-none-eabi-gcc"), *bw1.CFLAGS, f"-ffile-prefix-map={REPO}/=", *flags,
              "-I", work, "-c", HERE / "regional.c", "-o", obj)
    dll, _ = items.link_dll(work, f"PokewebRegionalDex{game}", [obj], names, symbols, ["ARM9"], game, "1.0.0", ["ARM9"])
    guards = [[site, binaries.read("ARM9", site, 8).hex()] for _, site in targets]
    return dll, guards


def main():
    cfg = json.loads((ITEMS_DIR / "games.json").read_text())["games"]
    out = REPO / "src/assets/codeinjection"
    manifest = {}
    for game in GAMES:
        dll, guards = build(game, cfg)
        (out / dll.name).write_bytes(dll.read_bytes())
        manifest[game] = {"fileName": dll.name, "guards": guards}
    (out / "regionalDexManifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main()
