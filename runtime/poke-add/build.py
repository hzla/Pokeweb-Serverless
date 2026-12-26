"""Build the two revision-0 BW2 PMC gift modules."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--rpm-tool", type=Path, required=True)
args = parser.parse_args()
tools = Path(os.environ.get("ARM_TOOLCHAIN_BIN", ""))
PATH_FLAGS = [f"-fmacro-prefix-map={REPO}=.", f"-fdebug-prefix-map={REPO}=."]


def run(*command):
    subprocess.run([str(arg) for arg in command], check=True)


with tempfile.TemporaryDirectory(prefix="poke-add-") as temp:
    work = Path(temp)
    symbols = work / "symbols.yml"
    symbols.write_text("Segments:\n  - ID: 12\n    Name: 12\n    Type: OVERLAY\nSymbols: []\n")
    for game in ("B2", "W2"):
        flags = ["-DBLACK2"] if game == "B2" else []
        run(tools / "arm-none-eabi-gcc", "-mthumb", "-mcpu=arm946e-s", "-Os", "-std=c11", "-Wall", "-Wextra", "-Werror",
            "-ffreestanding", "-fno-builtin", "-fno-unwind-tables", "-fno-asynchronous-unwind-tables",
            *PATH_FLAGS, *flags, "-c", HERE / "gift.c", "-o", work / "gift.o")
        run(tools / "arm-none-eabi-gcc", "-mthumb", "-mcpu=arm946e-s", *PATH_FLAGS, *flags, "-c", HERE / "hooks.S", "-o", work / "hooks.o")
        run(tools / "arm-none-eabi-ld", "-r", work / "gift.o", work / "hooks.o", "-o", work / "gift.elf")
        metadata = work / "metadata.yml"
        metadata.write_text(f"PMCGameID: {game}\nPMCModulePriority: 4\nPMCVersion: 1.0.0\n")
        run("java", "-cp", args.rpm_tool, "rpm.cli.RPMTool", "-i", work / "gift.elf", "--fourcc", "DLXF",
            "-o", REPO / f"src/assets/codeinjection/PokewebPokeAdd{game}.dll", "--esdb", symbols, "--meta", metadata,
            "--generate-relocations", "--strip")
