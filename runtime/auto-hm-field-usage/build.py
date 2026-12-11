"""Compile the four audited Auto HM Field Usage runtime profiles."""

import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
WORKSPACE = REPO.parent
TOOLCHAIN = Path(os.environ.get(
    "ARM_TOOLCHAIN_BIN",
    WORKSPACE / "toolchains/arm-gnu-toolchain-14.2.rel1-darwin-arm64-arm-none-eabi/bin",
))
JAR = Path(os.environ.get("RPM_TOOL_JAR", WORKSPACE / "pw2-build-work/ctrmap/CTRMap.jar"))
ASSETS = REPO / "src/assets/codeinjection"


def run(*args):
    return subprocess.check_output([str(arg) for arg in args], text=True)


def build(game, profile, version):
    work = HERE / "build" / game
    work.mkdir(parents=True, exist_ok=True)
    hooks = profile["hooks"]
    definitions = [f"#define AH_{name} {hook['type']}_{hook['segment']}_{hook['address']}"
                   for name, hook in hooks.items()]
    definitions += [f"#define AH_{name} {binding['address']}u" for name, binding in profile["bindings"].items()]
    definitions += [f"#define AH_{name} {value}u" for name, value in profile["layout"].items()]
    (work / "addresses.h").write_text("\n".join(definitions) + "\n")
    elf = work / "runtime.o"
    run(TOOLCHAIN / "arm-none-eabi-gcc", "-mthumb", "-mcpu=arm946e-s", "-Os", "-std=c11",
        f"-ffile-prefix-map={REPO}=.",
        "-Wall", "-Wextra", "-Werror", "-ffreestanding", "-fno-builtin", "-fno-jump-tables",
        "-fno-unwind-tables", "-fno-asynchronous-unwind-tables", "-I", work, "-c", HERE / "runtime.c", "-o", elf)
    if run(TOOLCHAIN / "arm-none-eabi-nm", "-u", elf).strip():
        raise ValueError(f"{game} has unresolved native imports.")
    segments = list(dict.fromkeys(hook["segment"] for hook in hooks.values()))
    (work / "symbols.yml").write_text("Segments:\n" + "".join(
        f"  - ID: {index}\n    Name: {segment}\n    Type: OVERLAY\n"
        for index, segment in enumerate(segments)) + "Symbols: []\n")
    (work / "metadata.yml").write_text(f"PMCGameID: {game}\nPMCModulePriority: 4\nPMCVersion: {version}\n")
    dll = work / f"AutoHmFieldUsage{game}.dll"
    dll.unlink(missing_ok=True)
    run("java", "-cp", JAR, "rpm.cli.RPMTool", "-i", elf, "--fourcc", "DLXF", "-o", dll,
        "--esdb", work / "symbols.yml", "--meta", work / "metadata.yml", "--generate-relocations", "--strip")
    dump = run("java", "-cp", JAR, "rpm.cli.RPMDump", "--fourcc", "DLXF", "-i", dll)
    actual = sorted((kind, segment, int(address, 16)) for kind, segment, address
                    in re.findall(r"Target: (\S+) @ (\S+) :: (\S+)", dump) if segment != "base")
    expected = sorted((hook["type"], hook["segment"], int(hook["address"], 16)) for hook in hooks.values())
    if actual != expected or "Import symbol" in dump:
        raise ValueError(f"{game} packaged hooks differ from the audited bindings: {actual}")
    return dll


def main():
    profiles = json.loads((HERE / "games.json").read_text())
    version = profiles["version"]
    builds = {game: build(game, profile, version) for game, profile in profiles["games"].items()}
    artifacts = {}
    for game, dll in builds.items():
        blob = dll.read_bytes()
        (ASSETS / dll.name).write_bytes(blob)
        artifacts[game] = hashlib.sha256(blob).hexdigest()
        print(f"{dll.name}: {len(blob)} bytes")
    (ASSETS / "autoHmFieldUsageManifest.json").write_text(json.dumps(artifacts, indent=2) + "\n")


if __name__ == "__main__":
    main()
