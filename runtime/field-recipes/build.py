"""Generate the relocatable field recipe runtime with the shared ARM/PMC toolchain."""
import json
import os
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

here = Path(__file__).resolve().parent
root = here.parents[1]
tools = Path(os.environ.get("ARM_TOOLCHAIN_BIN", root.parent / "toolchains/arm-gnu-toolchain-14.2.rel1-darwin-arm64-arm-none-eabi/bin"))
jar = os.environ.get("RPM_TOOL_JAR", root.parent / "pw2-build-work/ctrmap/CTRMap.jar")
path_map = f"-ffile-prefix-map={root}=."
with TemporaryDirectory() as tmp:
    build = Path(tmp)
    obj, dll = build / "fields.o", build / "fields.dll"
    (build / "symbols.yml").write_text("Segments:\n  - ID: 0\n    Name: ARM9\n    Type: EXECUTABLE\nSymbols: []\n")
    run([tools / "arm-none-eabi-gcc", "-mcpu=arm946e-s", "-mthumb", "-Os", "-ffreestanding", "-fno-builtin", "-fno-unwind-tables", "-Wall", "-Werror", path_map, "-c", here / "fields.c", "-o", obj], check=True)
    run(["java", "-cp", jar, "rpm.cli.RPMTool", "-i", obj, "--fourcc", "DLXF", "-o", dll, "--esdb", build / "symbols.yml", "--generate-relocations"], check=True)
    run([root / "node_modules/.bin/vite-node", root / "runtime/move-effects/describe.ts", dll, root / "src/assets/data/fieldRecipeRuntime.json", obj], cwd=root, check=True)

    binary = build / "reader.bin"
    run([tools / "arm-none-eabi-gcc", "-mcpu=arm946e-s", "-mthumb", "-Os", "-ffreestanding", path_map, "-c", here / "reader.c", "-o", obj], check=True)
    run([tools / "arm-none-eabi-objcopy", "-O", "binary", "-j", ".text", obj, binary], check=True)
    (root / "src/assets/data/fieldRecipeReader.json").write_text(json.dumps(list(binary.read_bytes())) + "\n")
