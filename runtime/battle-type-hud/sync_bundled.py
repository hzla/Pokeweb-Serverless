"""Publish independent, verified icon and move-preview modules into Pokeweb."""
from pathlib import Path
import argparse,hashlib,json,shutil,os
from rpm_read import read_rpm
HERE=Path(__file__).resolve().parent
ROOT=Path(os.environ.get('BTH_WORKSPACE_ROOT',HERE.parents[2] if HERE.parent.name=='runtime' else HERE.parents[1]))
APP=ROOT/'Pokeweb-Serverless';ASSETS=APP/'src/assets/codeinjection';RUNTIME=APP/'runtime/battle-type-hud'
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--moves',action='store_true',help='Sync only BW2 Move Effectiveness.')
parser.add_argument('--chips', action='store_true', help='Sync only verified BW2 italic chips.')
options=parser.parse_args()
if options.moves and options.chips: parser.error('Select only one component.')
version='0.4.31'
manifest=json.loads((ASSETS/'battleTypeHudManifest.json').read_text())
manifest['version']=version;manifest.setdefault('moveGames',{})
memory=json.loads((HERE/'build/memory-report.json').read_text())
if options.chips:
 chips_verified=json.loads((HERE/'build/chips-verification.json').read_text())
 dsi_verified=json.loads((HERE/'build/dsi-verification.json').read_text())
 types=['NULL','VALUE','FUNCTION_ARM','FUNCTION_THM','SECTION']
 for game in ('B2','W2'):
  name=f'TypeIconsChips{game}.dll'
  data=(HERE/'build'/name).read_bytes()
  rpm=read_rpm(data)
  digest=hashlib.sha256(data).hexdigest()
  assert digest==memory[name]['sha256']==chips_verified['release_sha256'][game]
  assert digest==dsi_verified['release_sha256'][game]['TypeIconsChips']
  assert rpm['bss']==364 and len([r for r in rpm['relocations'] if r['module']=='168'])==17
  assert all(r['module'] in ('base','168') for r in rpm['relocations']) and all(not s['attributes']&2 for s in rpm['symbols'])
  profile=manifest['games'][game]
  build=rpm['metadata']['PMCVersion']
  profile['builds'][build]={'codeHex':rpm['code'].hex(),'relocations':rpm['relocations'],'bssSize':rpm['bss'],
    'symbols':[dict(address=s['address'],type=types[s['type']],attributes=s['attributes']) for s in rpm['symbols']]}
  profile['variants']['chips']={'label':'Italic chips','version':build,'dllSha256':digest}
  (ASSETS/name).write_bytes(data)
 (ASSETS/'battleTypeHudManifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
 raise SystemExit(0)
move_verified=json.loads((HERE/'build/move-verification.json').read_text())
dsi_verified=json.loads((HERE/'build/dsi-verification.json').read_text())
modules=[('MoveEffectiveness','moveGames',24,6,'0.4.7')]
if not options.moves:
 verified=json.loads((HERE/'build/verification.json').read_text())
 alignment=json.loads((HERE/'build/player-alignment-verification.json').read_text())
 enemy_names=json.loads((HERE/'build/enemy-name-verification.json').read_text())
 circular_verified=json.loads((HERE/'build/circular-verification.json').read_text())
 solid_verified=json.loads((HERE/'build/solid-verification.json').read_text())
 chips_verified=json.loads((HERE/'build/chips-verification.json').read_text())
 modules.insert(0,('TypeIcons','games',364,17,'0.3.18'))
icon_names={'IsDsi','Add','AddPP','Main','Del','Release','Status','GetPfd','GetRule','GetProxy','PalAddr','PPGet','EffectiveTypes','ViewSrc','HpNumberBinding','NameDraw','SexDraw','LevelDraw','GaugePosition','EnemyPositions','EnemyTriplePositions','SpriteInit','CellInit','CellSelect'}
for game in ('B2','W2'):
 full=json.loads((HERE/f'profile-{game}.json').read_text())
 for module,key,state,hooks,component_version in modules:
  name=module+game+'.dll';data=(HERE/'build'/name).read_bytes();rpm=read_rpm(data)
  assert rpm['bss']==state and len([r for r in rpm['relocations'] if r['module']!='base'])==hooks
  assert all(r['module'] in ('base','168') for r in rpm['relocations']) and all(not s['attributes']&2 for s in rpm['symbols'])
  digest=hashlib.sha256(data).hexdigest();assert digest==memory[name]['sha256']
  assert digest==dsi_verified['release_sha256'][game][module]
  if module=='TypeIcons':assert digest==verified['release_sha256'][game]==alignment['corrected'][game]['release_sha256']==enemy_names['games'][game]['release_sha256']
  else:assert digest==move_verified['release_sha256'][game]
  profile=dict(full);is_icon=module=='TypeIcons'
  profile['hooks']=[h for h in full['hooks'] if h['name'].startswith('Move')!=is_icon]
  profile['signatures']=[s for s in full['signatures'] if (s['name'] in icon_names if is_icon else s['name'] not in icon_names or s['name'] in ('IsDsi','PPGet','EffectiveTypes','ViewSrc'))]
  profile['resources']=full['resources'] if is_icon else {}
  profile.update(overlay_id=168,graphicsArchive='a/0/1/1',revision=0)
  profile['dllSha256']=digest;profile['version']=component_version;profile['builds']=manifest[key].get(game,{}).get('builds',{})
  types=['NULL','VALUE','FUNCTION_ARM','FUNCTION_THM','SECTION']
  build={'codeHex':rpm['code'].hex(),'relocations':rpm['relocations'],'bssSize':rpm['bss'],
   'symbols':[dict(address=s['address'],type=types[s['type']],attributes=s['attributes']) for s in rpm['symbols']]}
  if not is_icon:
   debug=read_rpm((HERE/'build'/f'{module}{game}.debug.dll').read_bytes())
   color=next(s for s in debug['symbols'] if s['name']=='gMovePreviewColors')
   at=color['address'];assert color['size']==6 and rpm['code'][at:at+6]==bytes.fromhex('5e2bb3621f21')
   assert all(r['module']!='base' or not at<=r['address']<at+6 for r in rpm['relocations'])
   build['colorOffset']=at
  else:
   # Each style is its own DLL; letters is the profile's default build.
   profile['variants']={'letters':{'label':'Hexagonal letters','version':component_version,'dllSha256':digest}}
   for variant,module_name,variant_version,label,checked in (
     ('circular','TypeIconsCircular','0.3.25-circular','Circular icons',circular_verified),
     ('solid','TypeIconsSolid','0.3.24-solid','Angular HUD wedges',solid_verified),
     ('chips','TypeIconsChips','0.3.26-chips','Italic chips',chips_verified)):
    variant_name=f'{module_name}{game}.dll';variant_data=(HERE/'build'/variant_name).read_bytes()
    variant_rpm=read_rpm(variant_data);variant_digest=hashlib.sha256(variant_data).hexdigest()
    assert variant_rpm['bss']==state and len([r for r in variant_rpm['relocations'] if r['module']!='base'])==hooks
    assert all(r['module'] in ('base','168') for r in variant_rpm['relocations']) and all(not s['attributes']&2 for s in variant_rpm['symbols'])
    assert variant_rpm['metadata']['PMCVersion']==variant_version
    assert variant_digest==memory[variant_name]['sha256']==checked['release_sha256'][game]
    assert variant_digest==dsi_verified['release_sha256'][game][module_name]
    profile['builds'][variant_version]={'codeHex':variant_rpm['code'].hex(),'relocations':variant_rpm['relocations'],'bssSize':variant_rpm['bss'],
     'symbols':[dict(address=s['address'],type=types[s['type']],attributes=s['attributes']) for s in variant_rpm['symbols']]}
    profile['variants'][variant]={'label':label,'version':variant_version,'dllSha256':variant_digest}
    (ASSETS/variant_name).write_bytes(variant_data)
  profile['builds'][component_version]=build
  manifest[key][game]=profile;(ASSETS/name).write_bytes(data)
(ASSETS/'battleTypeHudManifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
if options.moves:
 print('Bundled BW2 Move Effectiveness Preview '+modules[0][4]+'.')
 raise SystemExit(0)
panel_changes=json.loads((ASSETS/'battleTypeHudPanelExpansion.json').read_text())
panel_changes.update(json.loads((HERE/'panel-expansion.json').read_text()))
(ASSETS/'battleTypeHudPanelExpansion.json').write_text(json.dumps(panel_changes,indent=2)+'\n')
RUNTIME.mkdir(parents=True,exist_ok=True)
if HERE!=RUNTIME:
 for path in HERE.iterdir():
  if path.name!='scanner_test.py' and path.is_file() and (path.suffix!='.md' or path.name=='README.md') and path.suffix in ('.py','.cpp','.h','.json','.java','.yml','.md','.txt','.cjs','.ts'):
   if path.name=='make_clean_test_rom.ts':
    (RUNTIME/path.name).write_text(path.read_text().replace('Pokeweb-Serverless/src/','src/'))
   else:shutil.copyfile(path,RUNTIME/path.name)
 (RUNTIME/'build').mkdir(exist_ok=True)
 for game in ('B2','W2'):
  shutil.copyfile(HERE/'build'/f'addresses-{game}.h',RUNTIME/'build'/f'addresses-{game}.h')
  for module in ('TypeIcons','MoveEffectiveness'):
   for name in (f'hooks-{module}-{game}.h',f'{module}{game}.dll',f'{module}{game}.debug.dll'):
    shutil.copyfile(HERE/'build'/name,RUNTIME/'build'/name)
  for name in (f'TypeIconsCircular{game}.dll',f'TypeIconsCircular{game}.debug.dll',
               f'TypeIconsSolid{game}.dll',f'TypeIconsSolid{game}.debug.dll',
               f'TypeIconsChips{game}.dll',f'TypeIconsChips{game}.debug.dll'):
   shutil.copyfile(HERE/'build'/name,RUNTIME/'build'/name)
 shutil.copyfile(HERE/'build/memory-report.json',RUNTIME/'build/memory-report.json')
(ASSETS/'type-icons-letters-preview.png').write_bytes((HERE/'build/icons/preview-8x.png').read_bytes())
(ASSETS/'type-icons-circular-preview.png').write_bytes((HERE/'build/icons-circular/preview-8x.png').read_bytes())
(ASSETS/'type-icons-solid-preview.png').write_bytes((HERE/'build/icons-solid/preview-8x.png').read_bytes())
(ASSETS/'type-icons-chips-preview.png').write_bytes((HERE/'build/icons-chips/preview-8x.png').read_bytes())
(RUNTIME/'reports').mkdir(exist_ok=True)
for name in ('memory-report.json','verification.json','circular-verification.json','solid-verification.json','chips-verification.json','move-verification.json','dsi-verification.json','compatibility-tests.json','pokeweb-install-verification.json','layout-verification.json','player-alignment-verification.json','enemy-name-verification.json'):
 if (HERE/'build'/name).exists():shutil.copyfile(HERE/'build'/name,RUNTIME/'reports'/name)
capture=HERE/'build/dsi-captured-state-verification.json'
if capture.exists() and json.loads(capture.read_text()).get('release_sha256')==memory['TypeIconsSolidW2.dll']['sha256']:
 shutil.copyfile(capture,RUNTIME/'reports/dsi-captured-state-verification.json')
else:
 (RUNTIME/'reports/dsi-captured-state-verification.json').unlink(missing_ok=True)
for name in ('captured-state-verification.json','standalone-install-verification.json'):
 (RUNTIME/'reports'/name).unlink(missing_ok=True)
 if (HERE/'build'/name).exists():
  shutil.copyfile(HERE/'build'/name,RUNTIME/'reports'/('historical-'+name))
for game in ('B2','W2'):
 live=HERE/'build'/f'live-{game}-split'
 for name,module in (('native-integration-0.json','TypeIcons'),('native-move-integration.json','MoveEffectiveness')):
  path=live/name
  if path.exists() and json.loads(path.read_text()).get('dll_sha256')==memory[f'{module}{game}.dll']['sha256']:
   shutil.copyfile(path,RUNTIME/'reports'/f'{game}-{name}')
  else:
   # A previous release's live report must not look like current validation.
   (RUNTIME/'reports'/f'{game}-{name}').unlink(missing_ok=True)
print('Bundled independent Type Icons and Move Effectiveness Preview '+version+'.')
