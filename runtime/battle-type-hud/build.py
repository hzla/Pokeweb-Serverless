"""Build both release and symbol-bearing debug PMC DLLs, without bundling."""
from pathlib import Path
import argparse
import hashlib, json, os, subprocess
HERE=Path(__file__).resolve().parent
ROOT=Path(os.environ.get("BTH_WORKSPACE_ROOT",HERE.parents[2] if HERE.parent.name=="runtime" else HERE.parents[1]))
# Repository root: __FILE__ and any debug info keep only repo-relative paths.
REPO=HERE.parents[1] if HERE.parent.name=="runtime" else HERE
TOOLS=Path(os.environ.get('BTH_TOOLCHAIN_BIN',ROOT/'toolchains/arm-gnu-toolchain-14.2.rel1-darwin-arm64-arm-none-eabi/bin'))
JAR=Path(os.environ.get('BTH_CTRMAP_JAR',ROOT/'White2Upgrade/CTRMap.jar'))
from rpm_read import read_rpm
def run(*args): subprocess.run([str(a) for a in args],check=True)
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bw1',action='store_true',help='Build BW1 Type Icons; bundling checks the DS acceptance ledger.')
    parser.add_argument('--moves',action='store_true',help='Build only BW2 Move Effectiveness.')
    parser.add_argument('--bw1-moves',action='store_true',help='Build BW1 Move Effectiveness; bundling checks the DS acceptance ledger.')
    parser.add_argument('--bw1-moves-trace',action='store_true',help='Build private target-selection diagnostic DLLs; never bundle.')
    parser.add_argument('--moves-tune',action='store_true',help='Build a separate White 2 ROM patch for positioning the doubles move label.')
    parser.add_argument('--redux',action='store_true',help='Build and bundle the checked White 2 Redux graphics profile.')
    parser.add_argument('--redux-rom',type=Path,help='Prepare the Redux profile from a local US White 2 ROM, then build it.')
    parser.add_argument('--chips', action='store_true', help='Build only the BW2 italic chips.')
    options=parser.parse_args()
    redux=options.redux or options.redux_rom is not None
    if options.moves_tune and (redux or options.moves or options.bw1 or options.bw1_moves or options.bw1_moves_trace):
        parser.error('--moves-tune builds a separate module')
    if redux:
        assert not (options.bw1 or options.bw1_moves or options.bw1_moves_trace), 'Redux targets White 2 only.'
        from redux_profile import prepare, bundle
        if options.redux_rom: prepare(options.redux_rom)
        assert (HERE/'redux-profile.json').exists(), 'Prepare the Redux graphics profile first.'
    build=HERE/'build';build.mkdir(exist_ok=True)
    run('javac','-cp',JAR,'-d',build,HERE/'Compact.java')
    reports={}
    modules=(
        ('TypeIcons','battle_type_hud.cpp',364,17,None,'0.3.18'),
        ('TypeIconsCircular','battle_type_hud.cpp',364,17,'ICON_VARIANT_CIRCULAR','0.3.25-circular'),
        ('TypeIconsSolid','battle_type_hud.cpp',364,17,'ICON_VARIANT_SOLID','0.3.24-solid'),
        ('TypeIconsChips','battle_type_hud.cpp',364,17,'ICON_VARIANT_CHIPS','0.3.26-chips'),
        ('MoveEffectiveness','move_effectiveness.cpp',24,6,None,'0.4.7'),
    )
    if options.chips:
        assert not (options.bw1 or options.bw1_moves or options.bw1_moves_trace or options.moves or options.moves_tune)
        modules=tuple(m for m in modules if m[0]=='TypeIconsChips')
    if options.moves:
        assert not (options.bw1 or options.bw1_moves or options.bw1_moves_trace or redux)
        modules=tuple(m for m in modules if m[0]=='MoveEffectiveness')
    if options.moves_tune:
        modules=(('MoveEffectivenessTune','move_effectiveness.cpp',28,6,'MOVE_LABEL_TUNE','0.4.7-tune'),)
    if redux:
        modules=tuple((*m[:-1],m[-1]+'-redux') for m in modules if m[0].startswith('TypeIcons'))
    if options.bw1:
        modules=tuple((module,'battle_type_hud_bw1.cpp',796,hooks,variant,
                       '0.1.3-bw1'+('-circular' if variant=='ICON_VARIANT_CIRCULAR' else '-solid' if variant else '')+'-candidate')
                      for module,_,_,hooks,variant,_ in modules
                      if module.startswith('TypeIcons') and variant!='ICON_VARIANT_CHIPS')
    if options.bw1_moves or options.bw1_moves_trace:
        assert not options.bw1, 'Select one BW1 component at a time.'
        modules=(('MoveEffectivenessTrace' if options.bw1_moves_trace else 'MoveEffectiveness',
                  'move_effectiveness.cpp',60 if options.bw1_moves_trace else 32,6,
                  'BW1_MOVE_TRACE' if options.bw1_moves_trace else None,
                  '0.1.6-bw1-moves-trace' if options.bw1_moves_trace else '0.1.6-bw1-moves-candidate'),)
    bw1=options.bw1 or options.bw1_moves or options.bw1_moves_trace
    games=('B','W') if bw1 else ('B2','W2')
    if redux or options.moves_tune: games=('W2',)
    overlay='94' if bw1 else '168'
    esdb=build/'esdb-bw1.yml' if bw1 else HERE/'esdb.yml'
    if bw1:esdb.write_text('Segments:\n  - ID: 0\n    Name: "94"\n    Type: OVERLAY\nSymbols: []\n')
    for game,module,source,state_size,hook_count,variant_define,version in [(g,*m) for g in games for m in modules]:
        assert (build/f'addresses-{game}.h').exists(), 'Run configure.py first'
        name=module+('Redux' if redux else '')+game
        obj=build/(name+'.o');elf=build/(name+'.elf')
        compile_args=[TOOLS/'arm-none-eabi-g++','-std=c++14','-mthumb','-march=armv5t',
            '-mno-thumb-interwork','-mno-long-calls','-Os','-Wall','-Wextra','-Werror',
            '-ffreestanding','-fno-builtin','-fno-jump-tables','-fvisibility=hidden','-fno-exceptions','-fno-rtti','-fstack-usage',
            '-fno-unwind-tables','-fno-asynchronous-unwind-tables',
            f'-fmacro-prefix-map={REPO}=.',f'-fdebug-prefix-map={REPO}=.','-DGAME_'+game,
            '-c',HERE/source,'-o',obj]
        if variant_define: compile_args.insert(-4,'-D'+variant_define)
        if redux: compile_args.insert(-4,'-DBATTLE_HUD_REDUX')
        run(*compile_args)
        run(TOOLS/'arm-none-eabi-ld','-r',obj,'-o',elf)
        assert not subprocess.check_output([str(TOOLS/'arm-none-eabi-nm'),'-u',str(elf)]).strip()
        # Load before ordinary priority-4 battle patches. This does not enlarge
        # the PMC heap; the unoptimized Cascade build has insufficient capacity.
        meta=build/(name+'.yml');meta.write_text(f'PMCGameID: {game}\nPMCModulePriority: 3\nPMCVersion: {version}\n')
        for debug in (True,False):
            dll=build/(name+('.debug' if debug else '')+'.dll')
            args=['java','-cp',JAR,'rpm.cli.RPMTool','-i',elf,'--fourcc','DLXF','-o',dll,
                  '--esdb',esdb,'--meta',meta,'--generate-relocations']
            if not debug: args.append('--strip')
            run(*args)
            if not debug:run('java','-cp',str(JAR)+os.pathsep+str(build),'Compact',dll)
            rpm=read_rpm(dll.read_bytes())
            assert rpm['bss']==state_size
            external=[r for r in rpm['relocations'] if r['module']!='base']
            assert len(external)==hook_count and all(r['module']==overlay for r in external)
            assert all(not s['attributes']&2 for s in rpm['symbols'])
            dll.with_suffix('.dump.txt').write_bytes(subprocess.check_output(
                ['java','-cp',str(JAR),'rpm.cli.RPMDump','--fourcc','DLXF','-i',str(dll)]))
            reports[dll.name]=dict(file_bytes=dll.stat().st_size,sha256=hashlib.sha256(dll.read_bytes()).hexdigest(),code_and_constants_bytes=len(rpm['code']),
                fixed_state_bytes=rpm['bss'],expanded_rpm_bytes=rpm['expanded_size'],
                retained_rpm_after_internal_fix_bytes=rpm['internal_fixed_size'],
                rpm_metadata_overhead_bytes=rpm['expanded_size']-len(rpm['code'])-rpm['bss'],
                icon_constants_bytes=324 if module=='TypeIconsSolid' else 396 if module=='TypeIconsChips' else 476 if module.startswith('TypeIcons') else 0,
                caught_marker_constants_bytes=0,
                external_hook_count=len(external),external_modules=[overlay],
                pmc_module_state_bytes=36,pmc_overlay_list_bytes=8,pmc_extern_list_bytes=8,
                pmc_allocator_headers_bytes=64,pmc_allocator_alignment_padding_bytes=4,
                estimated_total_pmc_heap_bytes=rpm['expanded_size']+120,
                estimated_retained_pmc_heap_bytes=rpm['internal_fixed_size']+120,
                battle_heap_allocations=0,added_sprites=0,added_palette_banks=0,added_graphics_vram_bytes=256 if module.startswith('TypeIcons') else 0,
                added_graphics_vram_max_bytes=512 if module.startswith('TypeIcons') else 0,
                added_hardware_oam_pieces_per_regular_player=1 if module.startswith('TypeIcons') else 0,
                existing_cell_resource_growth_bytes=8 if module.startswith('TypeIcons') else 0)
            if options.bw1:
                reports[dll.name].update(added_graphics_vram_bytes=256,added_graphics_vram_max_bytes=1536,
                    icon_constants_bytes=72 if module=='TypeIconsSolid' else 476,
                    added_palette_banks=6,added_sprites=0,battle_heap_allocations=0,
                    added_hardware_oam_pieces_per_panel=2,added_hardware_oam_pieces_max=12,
                    existing_cell_resource_growth_bytes=16,existing_cell_resource_growth_max_bytes=96,
                    added_hardware_oam_pieces_per_regular_player=2,
                    ds_gameplay_accepted=False,dsi_gameplay_accepted=False)
            elif options.bw1_moves:
                reports[dll.name].update(ds_gameplay_accepted=False,dsi_gameplay_accepted=False)
            if module.startswith('MoveEffectiveness'):
                label_vram=3456 if options.moves_tune else 1632
                reports[dll.name].update(battle_heap_allocations=3,added_graphics_vram_bytes=label_vram,
                    added_palette_banks=1,added_graphics_vram_max_bytes=label_vram)
        (build/(name+'.disassembly.txt')).write_bytes(subprocess.check_output(
            [str(TOOLS/'arm-none-eabi-objdump'),'-dr',str(elf)]))
    report_name='memory-report-moves-tune.json' if options.moves_tune else 'memory-report-redux.json' if redux else 'memory-report-bw1-moves-trace.json' if options.bw1_moves_trace else 'memory-report-bw1-moves.json' if options.bw1_moves else 'memory-report-bw1.json' if options.bw1 else 'memory-report.json'
    if (options.moves or options.chips) and (build/report_name).exists():
        reports={**json.loads((build/report_name).read_text()),**reports}
    (build/report_name).write_text(json.dumps(reports,indent=2)+'\n')
    if redux: bundle(chips_only=options.chips)
    print(json.dumps(reports,indent=2))
if __name__=='__main__': main()
