"""Build a US Black 2 or White 2 dialogue portrait DLL."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--rpm-tool", type=Path, required=True)
parser.add_argument("--game", choices=("W2", "B2"), default="W2")
args = parser.parse_args()
tools = Path(os.environ.get("ARM_TOOLCHAIN_BIN", ""))

def run(*argv):
    subprocess.run([str(a) for a in argv], check=True)

def black2_source(path):
    sites = json.loads((REPO / "src/assets/codeinjection/dialoguePortraitHooks.json").read_text())
    hooks = {site["IRDO"]["address"]: site["IREO"]["address"] for site in sites}

    def remap(match):
        address = int(match[0], 16)
        if address in hooks:
            mapped = hooks[address]
        elif address in (0x020158f9, 0x020159e9):
            mapped = address
        elif 0x0204aa00 <= address < 0x0204c400 or 0x02076800 <= address < 0x02077000:
            mapped = address - 0x2c
        elif address == 0x0214197c or 0x02150400 <= address < 0x0216e680 or 0x0217f640 <= address < 0x021b0000:
            mapped = address - 0x40
        else:
            raise ValueError(f"No Black 2 binding for {match[0]} in {path.name}")
        return f"0x{mapped:08x}"

    return re.sub(r"0x02[0-9a-fA-F]{6}\b", remap, path.read_text())

with tempfile.TemporaryDirectory(prefix="dialogue-portraits-") as temp:
    work = Path(temp)
    c, asm, elf = (work / name for name in ("field.o", "hooks.o", "field.elf"))
    runtime, hooks = HERE / "field_runtime.c", HERE / "field_hooks.s"
    if args.game == "B2":
        for path in (runtime, hooks):
            (work / path.name).write_text(black2_source(path))
        runtime, hooks = work / runtime.name, work / hooks.name
    run(tools / "arm-none-eabi-gcc", "-mthumb", "-mcpu=arm946e-s", "-Os", "-std=c11", "-Wall", "-Wextra", "-Werror",
        "-ffreestanding", "-fno-builtin", "-fno-unwind-tables", "-fno-asynchronous-unwind-tables",
        f"-ffile-prefix-map={REPO}/=", f"-ffile-prefix-map={work}/=",
        "-c", runtime, "-o", c)
    run(tools / "arm-none-eabi-as", hooks, "-o", asm)
    run(tools / "arm-none-eabi-ld", "-r", c, asm, "-o", elf)
    symbols = work / "symbols.yml"
    symbols.write_text("Segments:\n  - ID: 0\n    Name: ARM9\n    Type: EXECUTABLE\n"
        "  - ID: 12\n    Name: 12\n    Type: OVERLAY\n  - ID: 36\n    Name: 36\n    Type: OVERLAY\nSymbols: []\n")
    meta = work / "metadata.yml"
    meta.write_text(f"PMCGameID: {args.game}\nPMCModulePriority: 4\nPMCVersion: 1.2.0\n")
    out = REPO / f"src/assets/codeinjection/DialoguePortraits{args.game}.dll"
    run("java", "-cp", args.rpm_tool, "rpm.cli.RPMTool", "-i", elf, "--fourcc", "DLXF", "-o", out,
        "--esdb", symbols, "--meta", meta, "--generate-relocations", "--strip")
