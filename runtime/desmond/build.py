"""Rebuild the browser core with Emscripten 5.0.7, zlib, and patch.

Run "embuilder build zlib" once, then "python3 build.py PORT LOADER_CPP".
Pass two local source inputs, kept outside the web app:
  1. 44670/desmume-wasm checkout at 1015846aa90741d22bd0e93286a7921e607685c2
  2. The unmodified desmume/src/utils/decrypt/decrypt.cpp and adjacent decrypt.h from TASEmulators/desmume
     76357662bed98ec13c7ba5b03ddeea537109fe65 (the matching bool ROM loader API).
Only the Emscripten suffix of the existing player is generated.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
PLAYER = HERE.parents[1] / 'public/desmond'
EXPORTS = """
_main _malloc _realloc _setSampleRate _prepareRomBuffer _getSymbol _loadROM
_savGetSize _savGetPointer _savUpdateChangeFlag _stateGetSize _stateGetPointer
_saveState _loadState _runFrame _fillAudioBuffer _zlibCompress _zlibDecompress
_chtGetList _chtAddItem _utilStrLen _micWriteSamples _emuSetOpt _setRenderScale _setBrowserJit _browserJitStats
""".split()
SOURCES = """
armcpu arm_instructions bios cp15 common debug driver Database emufile encrypt FIFO
firmware GPU path readwrite wifi MMU NDSSystem ROMReader render3D rtc saves
slot2 SPU matrix gfx3d movie frontend/modules/Disassembler
utils/advanscene utils/datetime utils/guid utils/emufat utils/fsnitro utils/xstring
utils/decrypt/crc utils/decrypt/header utils/vfat utils/dlditool
utils/colorspacehandler/colorspacehandler cheatSystem texcache rasterize
metaspu/metaspu version mic filter/xbrz filter/deposterize
""".split()
RETRO = """
compat/compat_strl file/file_path file/retro_dirent file/retro_stat
encodings/encoding_utf
""".split()


def verify(path, digest):
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Unexpected source revision for {path}")


def decode(src, table, length):
    # Classify encodings once, using the exact handler names in the port.
    # Key by instruction bits, never by address (overlays can replace code).
    names = re.findall(r'TABDECL\((OP_\w+)\)', (src / table).read_text())
    if len(names) != length:
        raise ValueError('Unexpected decoder table')
    return names


def dispatch(names, proc):
    return '\n'.join(f'case {i}: return {name}<{proc}>(op);'
                     for i, name in enumerate(dict.fromkeys(names)))


def arm_fast_decode(names):
    # Only the handlers with a short inline path in browser_arm.h.
    # Use the port's complete encoding table, including reserved encodings.
    kinds = ['B', 'BL', 'BX', 'CMP_IMM_VAL', 'CMP_LSL_IMM', 'MOV_LSL_IMM',
             'MOV_IMM_VAL', 'ADD_IMM_VAL', 'SUB_IMM_VAL', 'AND_IMM_VAL', 'ADD_LSL_IMM',
             'LDR_P_IMM_OFF', 'STR_P_IMM_OFF', 'LDRH_P_IMM_OFF', 'STRH_P_IMM_OFF',
             'LDMIA_W', 'STMIA_W', 'TST_IMM_VAL']
    if any('OP_' + k not in names for k in kinds):
        raise ValueError('Unexpected ARM decoder table')
    rows = ['ArmKind::' + (n[3:] if n[3:] in kinds else 'Other') for n in names]
    return ('enum class ArmKind : u8 { Other, ' + ', '.join(kinds) + ' };\n'
            'static constexpr ArmKind armFastDecode[] = {\n' + ',\n'.join(rows) + '\n};\n')


def thumb_decode(names):
    # Upper ten bits determine the handler, scaled immediate offsets,
    # shift amount and (for imm8 encodings) the destination register.
    labels = [name[3:] for name in dict.fromkeys(names)]
    rows = []
    for index, name in enumerate(names):
        arg = index & 31
        if name in ('OP_LDR_IMM_OFF', 'OP_STR_IMM_OFF'):
            arg *= 4
        elif name in ('OP_LDRH_IMM_OFF', 'OP_STRH_IMM_OFF'):
            arg *= 2
        elif name == 'OP_B_COND':
            arg = (index >> 2) & 15
        elif name.endswith(('_IMM8', '_PCREL', '_SPREL')):
            arg = (index >> 2) & 7
        rows.append(f'{{ThumbKind::{name[3:]}, {arg}}}')
    return ('enum class ThumbKind : u8 {' + ', '.join(labels) + '};\n'
            'struct ThumbDecode { ThumbKind kind; u8 arg; };\n'
            'static constexpr ThumbDecode thumbDecode[] = {\n' + ',\n'.join(rows) + '\n};\n')


def build(args, out, simd):
    root = args.port.resolve() / 'desmume'
    src = root / 'src'
    frontend = root / 'wasm-port/main.cpp'
    verify(frontend, '5311488502c6cbe5d6deca22e17ef9f178610f38c29eff3cf7b02a07f5e6a74f')
    verify(args.loader, 'c903cfe9a8d26a755744940e1606746252a5b83e2b4f979eb72e65fd7abcb323')
    for source, patch in [
        (frontend, 'frontend.patch'),
        (src / 'armcpu.cpp', 'armcpu.patch'),
        (src / 'arm_instructions.cpp', 'arm_instructions.patch'),
        (src / 'GPU.cpp', 'GPU.patch'),
        (src / 'gfx3d.cpp', 'gfx3d.patch'),
        (src / 'FIFO.cpp', 'FIFO.patch'),
        (src / 'MMU.cpp', 'MMU.patch'),
        (src / 'NDSSystem.cpp', 'NDSSystem.patch'),
        (src / 'rasterize.cpp', 'webgl.patch'),
        (src / 'mc.cpp', 'battery.patch'),
        (src / 'slot1.cpp', 'slot1.patch'),
    ]:
        target = out / source.name
        target.write_text(source.read_text())
        subprocess.run(['patch', '-F', '0', '-i', HERE / patch, target], check=True, cwd=out)
    header = args.loader.with_name('decrypt.h')
    verify(header, 'c5c7aa49e277cc2d34acbe0f920d71ef2377e3798d86eea33a5276afb3939381')
    shutil.copyfile(header, out / 'decrypt.h')
    shutil.copyfile(args.loader, out / 'loader.cpp')
    shutil.copyfile(HERE / 'webgl.h', out / 'webgl.h')
    shutil.copyfile(HERE / 'browser_jit.h', out / 'browser_jit.h')
    shutil.copyfile(HERE / 'browser_interpreter.h', out / 'browser_interpreter.h')
    shutil.copyfile(HERE / 'browser_display.h', out / 'browser_display.h')
    # armcpu.cpp includes thumb_instructions.cpp so both the Thumb switch
    # and the original fallback table share one copy of each handler.
    thumb = decode(src, 'thumb_tabdef.inc', 1024)
    (out / 'thumb_decode.inc').write_text(thumb_decode(thumb))
    (out / 'thumb_dispatch.inc').write_text(dispatch(thumb, 0))
    arm = (out / 'arm_instructions.cpp').read_text()
    names = decode(src, 'instruction_tabdef.inc', 4096)
    (out / 'arm_fast_decode.inc').write_text(arm_fast_decode(names))
    shutil.copyfile(HERE / 'browser_arm.h', out / 'browser_arm.h')
    ids = {name: str(i) for i, name in enumerate(dict.fromkeys(names))}
    arm += '\nstatic constexpr u16 armDecode[] = {' + ','.join(map(ids.get, names)) + '};\n'
    for proc, cpu in enumerate([9, 7]):
        arm += f'\nu32 browserArm{cpu}(u32 op) {{ switch (armDecode[INSTRUCTION_INDEX(op)]) {{\n'
        arm += dispatch(names, proc)
        arm += '\ndefault: __builtin_unreachable(); } }\n'
    (out / 'arm_instructions.cpp').write_text(arm)
    # Build both sides of the geometry FIFO together so the compiler
    # can inline packed DMA command decoding and the 64-word drain.
    with (out / 'gfx3d.cpp').open('a') as stream:
        stream.write('\n#include "FIFO.cpp"\n')
    patched = {'MMU', 'GPU', 'gfx3d', 'arm_instructions', 'rasterize', 'armcpu', 'NDSSystem'}
    files = [(out if name in patched else src) / (name + '.cpp') for name in SOURCES if name != 'FIFO']
    for folder in ['addons', 'utils/libfat', 'utils/tinyxml']:
        files.extend(sorted((src / folder).glob('*.cpp')))
    files.extend(src / 'libretro-common' / (name + '.c') for name in RETRO)
    files.extend([out / 'slot1.cpp', out / 'mc.cpp', out / 'loader.cpp', out / 'main.cpp'])

    def compile_source(path):
        obj = out / (path.name + '.o')
        compiler = ['emcc'] if path.suffix == '.c' else ['em++', '-std=c++14']
        if simd:
            compiler.extend(['-msimd128', '-msse2'])
        includes = [src, src / 'libretro-common/include', src / 'frontend', root / 'wasm-port']
        if path.name == 'wifi.cpp':
            compiler.extend(['-include', 'sys/types.h', '-include', 'sys/select.h'])
        if path.name == 'loader.cpp':
            includes.append(src / 'utils/decrypt')
        # Keep local paths and randomized staging directories out of assertion strings.
        subprocess.run([*compiler, '-O3', '-DHOST_32', '-DHAVE_LIBZ',
                        f'-ffile-prefix-map={root}=desmume', f'-ffile-prefix-map={out}=wasm-port',
                        *['-I' + str(p) for p in includes],
                        '-c', path, '-o', obj], cwd=out, check=True)
        return obj

    with ThreadPoolExecutor(max_workers=6) as pool:
        objects = list(pool.map(compile_source, files))
    symbols = ['--profiling-funcs'] if getattr(args, 'profile', False) else []
    subprocess.run(['em++', *objects, *symbols, *(['-msimd128'] if simd else []), '-O3', '-lz', '-sINITIAL_MEMORY=1GB',
                    '-sALLOW_TABLE_GROWTH=1', '-sSTACK_SIZE=5MB', '-sEXPORTED_FUNCTIONS=' + ','.join(EXPORTS),
                    '-sEXPORTED_RUNTIME_METHODS=HEAPU8', '-o', 'desmond.js'], cwd=out, check=True)
    js = (out / 'desmond.js').read_text()
    marker = 'var Module=typeof Module'
    prefix, found, _ = (PLAYER / 'desmond.js').read_text().partition(marker)
    if not found or not js.startswith(marker):
        raise RuntimeError('Unexpected Emscripten bootstrap')
    return prefix + js


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('port', type=Path)
    parser.add_argument('loader', type=Path)
    parser.add_argument('--output', type=Path, default=PLAYER)
    parser.add_argument('--profile', action='store_true', help='Keep Wasm function names for browser CPU profiles')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        base = Path(folder).resolve()
        vector, scalar = base / 'vector', base / 'scalar'
        vector.mkdir()
        scalar.mkdir()
        # Both variants use one JS loader. Never ship mismatched WASM import tables.
        js = build(args, vector, True)
        if build(args, scalar, False) != js:
            raise RuntimeError("Desmond SIMD and compatibility builds need identical bindings")
        args.output.mkdir(parents=True, exist_ok=True)
        (args.output / 'desmond.js').write_text(js)
        shutil.copyfile(vector / 'desmond.wasm', args.output / 'desmond.wasm')
        shutil.copyfile(scalar / 'desmond.wasm', args.output / 'desmond-scalar.wasm')
