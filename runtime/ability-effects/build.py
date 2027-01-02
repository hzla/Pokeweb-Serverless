"""Build the position-relocatable rule template; no ROM input or remote services."""
from pathlib import Path
import base64,json,os,subprocess,sys,zlib
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
WORKSPACE=ROOT.parent
TOOLS=Path(os.environ.get('ARM_TOOLCHAIN_BIN',WORKSPACE/'toolchains/arm-gnu-toolchain-14.2.rel1-darwin-arm64-arm-none-eabi/bin'))
JAR=Path(os.environ.get('RPM_TOOL_JAR',WORKSPACE/'pw2-build-work/ctrmap/CTRMap.jar'))
BUILD=Path(os.environ.get('ABILITY_EFFECTS_BUILD_DIR', HERE/'build')).resolve();BUILD.mkdir(parents=True,exist_ok=True)
def run(*args):subprocess.run([str(arg) for arg in args],check=True)
if len(sys.argv)==1:
    # Released bundles are verification inputs, not current build outputs.
    run(sys.executable,HERE/'build.py','--stat-stage-conditions-only')
    raise SystemExit(0)
run(sys.executable,HERE/'generate_move_classes.py')

(BUILD/'rules-meta.yml').write_text('PMCVersion: ability-rules-1\nPMCModulePriority: 4\n')
(BUILD/'rules-symbols.yml').write_text('Segments:\n  - ID: 0\n    Name: ARM9\n    Type: EXECUTABLE\nSymbols: []\n')
variants=[('',[],'abilityRuleRuntime.json'),('-priority',['-DABILITY_PRIORITY'],'abilityRuleRuntimePriority.json'),('-library',['-DABILITY_PRIORITY','-DABILITY_LIBRARY'],'abilityRuleRuntimeLibrary.json'),('-recipes',['-DABILITY_PRIORITY','-DABILITY_LIBRARY','-DABILITY_RECIPES'],'abilityRuleRuntimeRecipes.json'),('-client',['-DABILITY_PRIORITY','-DABILITY_LIBRARY','-DABILITY_RECIPES','-DABILITY_CLIENT_TRAPS'],'abilityRuleRuntimeClient.json')]
# Retain every earlier template for exact validation of existing exported ROMs.
variants += [(suffix+'-grouped',defines+['-DABILITY_POPUP_GROUPS'],asset.replace('.json','Grouped.json')) for suffix,defines,asset in variants]
variants += [(suffix+'-weather',defines+['-DABILITY_WEATHER_GUARD'],asset.replace('Grouped.json','Weather.json')) for suffix,defines,asset in variants if suffix in ['-recipes-grouped','-client-grouped']]
variants += [(suffix+'-scoped',defines+['-DABILITY_SCOPED'],asset.replace('Weather.json','Scoped.json')) for suffix,defines,asset in variants if suffix in ['-recipes-grouped-weather','-client-grouped-weather']]
variants += [(suffix+'-actions',defines+['-DABILITY_ACTIONS'],asset.replace('Scoped.json','Actions.json')) for suffix,defines,asset in variants if suffix in ['-recipes-grouped-weather-scoped','-client-grouped-weather-scoped']]
bundle_path=ROOT/'src/assets/data/abilityRuleRuntimeOptimized.json'
optimized=json.loads(bundle_path.read_text())if bundle_path.exists()else{}
classes_path=ROOT/'src/assets/data/abilityRuleRuntimeMoveClasses.json'
classes=json.loads(classes_path.read_text())if classes_path.exists()else{}
messages_path=ROOT/'src/assets/data/abilityRuleRuntimeMessages.json'
messages=json.loads(messages_path.read_text())if messages_path.exists()else{}
custom_path=ROOT/'src/assets/data/abilityRuleRuntimeCustomFlags.json'
custom=json.loads(custom_path.read_text())if custom_path.exists()else{}
results_path=ROOT/'src/assets/data/abilityRuleRuntimeActionResults.json'
results=json.loads(results_path.read_text())if results_path.exists()else{}
source_path=ROOT/'src/assets/data/abilityRuleRuntimeStatSource.json'
source={}
compact_path=ROOT/'src/assets/data/abilityRuleRuntimeCompact.json'
compact={}
shadow_tag='--shadow-tag' in sys.argv
move_flag_conditions='--move-flag-conditions' in sys.argv
traps='--traps' in sys.argv
field_forms='--field-forms' in sys.argv
editable_stat_abilities='--editable-stat-abilities' in sys.argv or field_forms
custom_setters='--custom-field-setters' in sys.argv or shadow_tag or move_flag_conditions or editable_stat_abilities
stat_stage_conditions='--stat-stage-conditions-only' in sys.argv or custom_setters or traps
effect_conditions='--effect-conditions-only' in sys.argv or stat_stage_conditions
field_conditions='--field-conditions-only' in sys.argv or effect_conditions
zen_mode_messages='--zen-mode-messages-only' in sys.argv or field_conditions
form_conversion='--form-conversion-only' in sys.argv or zen_mode_messages
status_extensions='--status-extensions-only' in sys.argv or form_conversion
weather_moves='--weather-moves-only' in sys.argv or status_extensions
protect='--protect-only' in sys.argv or weather_moves
strikes='--strikes-only' in sys.argv or protect
environment='--environment-only' in sys.argv or strikes
native_flags='--native-flags-only' in sys.argv or environment
native_flags_path=ROOT/('src/assets/data/abilityRuleRuntimeEffectConditions.json' if effect_conditions else 'src/assets/data/abilityRuleRuntimeFieldConditions.json' if field_conditions else 'src/assets/data/abilityRuleRuntimeZenModeMessages.json' if zen_mode_messages else 'src/assets/data/abilityRuleRuntimeFormConversion.json' if form_conversion else 'src/assets/data/abilityRuleRuntimeStatusExtensions.json' if status_extensions else 'src/assets/data/abilityRuleRuntimeWeatherMoves.json' if weather_moves else 'src/assets/data/abilityRuleRuntimeProtect.json' if protect else 'src/assets/data/abilityRuleRuntimeStrikes.json' if strikes else 'src/assets/data/abilityRuleRuntimeEnvironment.json' if environment else 'src/assets/data/abilityRuleRuntimeNativeFlags.json')
if stat_stage_conditions:
    native_flags_path=ROOT/'src/assets/data/abilityRuleRuntimeStatStageConditions.json'
if custom_setters:
    native_flags_path=ROOT/'src/assets/data/abilityRuleRuntimeCustomFieldSetters.json'
if shadow_tag:
    native_flags_path=ROOT/'src/assets/data/abilityRuleRuntimeShadowTag.json'
if move_flag_conditions:
    native_flags_path=ROOT/'src/assets/data/abilityRuleRuntimeMoveFlagConditions.json'
if traps:
    native_flags_path=ROOT/'src/assets/data/abilityRuleRuntimeTraps.json'
if editable_stat_abilities:
    native_flags_path=ROOT/'src/assets/data/abilityRuleRuntimeEditableStatAbilities.json'
if field_forms:
    native_flags_path=ROOT/'src/assets/data/abilityRuleRuntimeFieldForms.json'
if effect_conditions and os.environ.get('ABILITY_EFFECT_CONDITION_OUTPUT'):
    native_flags_path=Path(os.environ['ABILITY_EFFECT_CONDITION_OUTPUT']).resolve()
compact_mode='--compact-only' in sys.argv or native_flags
variants=[(suffix,defines,asset,False)for suffix,defines,asset in variants]+[(suffix+'-optimized',defines+['-DABILITY_FILTER_EVENTS'],asset,True)for suffix,defines,asset in variants]
variants=[(suffix,defines,asset,fast,slots) for suffix,defines,asset,fast in variants for slots in ([4,8,16] if compact_mode else [16])]
if field_conditions:
    variants += [(suffix,defines,asset+'-form',fast,slots) for suffix,defines,asset,fast,slots in variants if '-DABILITY_RECIPES' in defines]
for suffix,defines,asset,fast,slots in variants:
    if field_forms:
        if not asset.endswith('-form'): continue
        defines=defines+['-DABILITY_FIELD_FORMS']
    if editable_stat_abilities:
        defines=defines+['-DABILITY_EDITABLE_STAT_ABILITIES']
        if '-DABILITY_LIBRARY' in defines: defines+=['-DABILITY_MOVE_FLAG_CONDITIONS']
        if '-DABILITY_CLIENT_TRAPS' in defines: defines+=['-DABILITY_SHADOW_TAG']
    if traps:
        # The menu hook needs none of the recipe engine, which is most of the client variants' size.
        if '-DABILITY_RECIPES' in defines: continue
        defines=defines+['-DABILITY_CLIENT_TRAPS','-DABILITY_SHADOW_TAG']
        if '-DABILITY_LIBRARY' in defines: defines+=['-DABILITY_MOVE_FLAG_CONDITIONS']
    if shadow_tag:
        if '-DABILITY_CLIENT_TRAPS' not in defines: continue
        defines=defines+['-DABILITY_SHADOW_TAG']
    if move_flag_conditions:
        if '-DABILITY_LIBRARY' not in defines: continue
        defines=defines+['-DABILITY_MOVE_FLAG_CONDITIONS']
        if '-DABILITY_CLIENT_TRAPS' in defines and not shadow_tag:
            defines+=['-DABILITY_SHADOW_TAG']
    if custom_setters:
        if '-DABILITY_RECIPES' in defines:
            defines=defines+['-DCUSTOM_FIELD_SETTERS']
        elif not (move_flag_conditions or editable_stat_abilities): continue
    stat_source="--stat-source-only" in sys.argv or compact_mode
    action_results="--action-results-only" in sys.argv or stat_source
    custom_flags="--custom-flags-only" in sys.argv or action_results
    custom_messages="--messages-only" in sys.argv or custom_flags
    custom_classes="--move-classes-only" in sys.argv or custom_messages
    if custom_classes:
        if not fast or '-DABILITY_POPUP_GROUPS' not in defines: continue
        suffix+='-classes';defines=defines+['-DABILITY_MOVE_CLASSES','-DABILITY_POWER_RATIO','-DABILITY_STAT_POPUPS']
        if custom_messages: suffix+='-messages';defines+=['-DABILITY_BATTLE_MESSAGES']
        if custom_flags: suffix+='-custom';defines+=['-DABILITY_CUSTOM_FLAGS']
        if action_results: suffix+='-results';defines+=['-DABILITY_ACTION_RESULTS']
        if stat_source: suffix+='-source';defines+=['-DABILITY_STAT_SOURCE']
        if compact_mode: suffix+=f'-compact-{slots}';defines+=['-DABILITY_COMPACT',f'-DABILITY_EFFECT_SLOTS={slots}']
        if native_flags: suffix+='-native-flags';defines+=['-DABILITY_NATIVE_MOVE_FLAGS']
        if environment: suffix+='-environment';defines+=['-DABILITY_ENVIRONMENT']
        if strikes: suffix+='-strikes';defines+=['-DABILITY_STRIKES']
        if protect: suffix+='-protect';defines+=['-DABILITY_PROTECT']
        if protect and os.environ.get('ABILITY_PROTECT_TEST')=='1': defines+=['-DABILITY_PROTECT_TEST']
        if weather_moves: suffix+='-weather-moves';defines+=['-DABILITY_WEATHER_MOVES']
        if status_extensions: suffix+='-status-extensions';defines+=['-DABILITY_STATUS_EXTENSIONS']
        if form_conversion and '-DABILITY_RECIPES' in defines and (not field_conditions or asset.endswith('-form')):
            suffix+='-form-conversion';defines+=['-DABILITY_FORM_CONVERSION']
            if zen_mode_messages: suffix+='-zen-mode-messages';defines+=['-DABILITY_ZEN_MODE_MESSAGES']
            if os.environ.get('ABILITY_FORM_CONVERSION_TEST')=='1': defines+=['-DABILITY_FORM_CONVERSION_TEST']
        if status_extensions and os.environ.get('ABILITY_STATUS_TEST')=='1': defines+=['-DABILITY_STATUS_TEST']
        if weather_moves and os.environ.get('ABILITY_WEATHER_TEST')=='1': defines+=['-DABILITY_WEATHER_TEST']
        if field_conditions: suffix+='-field-conditions';defines+=['-DABILITY_FIELD_CONDITIONS']
        if effect_conditions:
            suffix=f"-{asset.replace('.json', '')}-{slots}-effects"
            defines+=['-DABILITY_EFFECT_CONDITIONS']
        if stat_stage_conditions:
            suffix+='-stat-stage';defines+=['-DABILITY_STAT_STAGE_CONDITIONS']
    if "--optimized-only" in sys.argv and not fast: continue
    if "--legacy-only" in sys.argv and fast: continue
    if "--actions-only" in sys.argv and "-DABILITY_ACTIONS" not in defines: continue
    if "--scoped-only" in sys.argv and "-DABILITY_SCOPED" not in defines: continue
    if form_conversion and not field_conditions and '-DABILITY_RECIPES' not in defines: continue
    obj=BUILD/f'rules{suffix}.o'
    run(TOOLS/'arm-none-eabi-gcc','-std=c11','-mthumb','-mcpu=arm946e-s','-Os','-Wall','-Wextra','-Werror','-Wno-parentheses',
        '-ffreestanding','-fno-builtin','-fno-jump-tables','-fno-unwind-tables','-fno-asynchronous-unwind-tables','-fvisibility=hidden',
        f'-fmacro-prefix-map={ROOT}=.',f'-fdebug-prefix-map={ROOT}=.',*defines,'-c',HERE/'rules.c','-o',obj)
    dll=BUILD/f'rules{suffix}-template.dll';dll.unlink(missing_ok=True)
    run('java','-cp',JAR,'rpm.cli.RPMTool','-i',obj,'--fourcc','DLXF','-o',dll,'--esdb',BUILD/'rules-symbols.yml','--meta',BUILD/'rules-meta.yml','--generate-relocations')
    destination=BUILD/('optimized-'+asset)if fast else ROOT/'src/assets/data'/asset
    run(ROOT/'node_modules/.bin/vite-node',HERE/'describe.ts',dll,destination)
    if compact_mode:
        contents=destination.read_bytes().strip()
        compact.setdefault(asset,{})[str(slots)]=base64.b64encode(zlib.compress(contents,9)).decode() if field_conditions else json.loads(contents)
    elif stat_source: source[asset]=json.loads(destination.read_text())
    elif action_results: results[asset]=json.loads(destination.read_text())
    elif custom_flags: custom[asset]=json.loads(destination.read_text())
    elif custom_messages: messages[asset]=json.loads(destination.read_text())
    elif custom_classes: classes[asset]=json.loads(destination.read_text())
    elif fast: optimized[asset]=json.loads(destination.read_text())
if compact_mode:
    (native_flags_path if native_flags else compact_path).write_text(json.dumps(compact,separators=(',',':'))+'\n')
elif "--stat-source-only" in sys.argv:
    source_path.write_text(json.dumps(source,separators=(',',':'))+'\n')
elif "--action-results-only" in sys.argv:
    results_path.write_text(json.dumps(results,separators=(',',':'))+'\n')
elif "--custom-flags-only" in sys.argv:
    custom_path.write_text(json.dumps(custom,separators=(',',':'))+'\n')
elif "--messages-only" in sys.argv:
    messages_path.write_text(json.dumps(messages,separators=(',',':'))+'\n')
elif "--move-classes-only" in sys.argv:
    classes_path.write_text(json.dumps(classes,separators=(',',':'))+'\n')
elif "--legacy-only" not in sys.argv:
    bundle_path.write_text(json.dumps(optimized,separators=(',',':'))+'\n')
