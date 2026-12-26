"""Build the standalone WebAssembly controller with clang and wasm-ld."""
import os
import subprocess
import tempfile
from pathlib import Path

from particle_math import write_particle_tables

HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parents[1] / "src/assets/mega/megaParticles.wasm"


def main():
    with tempfile.TemporaryDirectory() as directory:
        with (Path(directory) / "particle_constants.h").open("w") as header:
            header.write("#define PARTICLE_GLOBAL (&previewSystems)\n#define TRIG_TABLE trig\n")
            write_particle_tables(header)
        subprocess.run([
            os.environ.get("WASM_CC", "clang"), "--target=wasm32", "-std=gnu99", "-Oz",
            "-fwrapv", "-nostdlib", "-ffreestanding", "-Wall", "-Werror", "-I", directory,
            "-Wl,--no-entry,--export=trig_table,--export=guide,--strip-all",
            str(HERE / "src/mega_preview.c"), "-o", str(OUTPUT),
        ], check=True)
        OUTPUT.chmod(0o644)


if __name__ == "__main__":
    main()
