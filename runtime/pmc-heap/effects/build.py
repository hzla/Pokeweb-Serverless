"""Build the in-overlay BW2 effects allocator with ARM GNU tools."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[2] / 'src/assets/data/pmcEffectsHeap.json'
PREFIX = Path(os.environ.get('ARM_TOOLCHAIN_BIN', '')) / 'arm-none-eabi-'


def run(tool, *args):
    return subprocess.check_output([str(PREFIX) + tool, *args], cwd=tmp, text=True)


with tempfile.TemporaryDirectory() as tmp:
    Path(tmp, 'layout.ld').write_text('''
SECTIONS {
    . = 0;
    .text : { *(.text*) *(.rodata*) }
    . = ALIGN(4);
    services = .;
    .data : { LONG(0); LONG(0); LONG(0); LONG(0); *(.data*) }
    .bss : { *(.bss*) }
    end = .;
}
''')
    run('gcc', '-Os', '-mcpu=arm946e-s', '-mthumb', '-ffreestanding', '-Wall', '-Werror',
        '-c', HERE / 'effects.c', '-o', 'effects.o')
    run('ld', '--emit-relocs', '-T', 'layout.ld', 'effects.o', '-o', 'effects.elf')
    run('objcopy', '-O', 'binary', 'effects.elf', 'effects.bin')
    symbols = {name: int(at, 16) for at, kind, name in
               (line.split() for line in run('nm', 'effects.elf').splitlines())}
    relocations = []
    for line in run('objdump', '-r', 'effects.elf').splitlines():
        if 'R_ARM_' not in line:
            continue
        at, kind, target = line.split()
        if kind == 'R_ARM_ABS32':
            relocations.append(int(at, 16))
        elif kind not in ('R_ARM_THM_JUMP11', 'R_ARM_THM_CALL'):
            raise ValueError(line)
    image = Path(tmp, 'effects.bin').read_bytes()
    result = {k: symbols[k] for k in ('readImage', 'prepareImage', 'rejectImage', 'fixImage', 'freeImage', 'services', 'slots', 'end')}
    result.update(relocations=relocations, code=image.hex())
    OUT.write_text(json.dumps(result, indent=2) + '\n')
