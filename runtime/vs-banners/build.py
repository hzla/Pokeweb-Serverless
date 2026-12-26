"""Build the four US revision-zero Expanded VS Banners PMC modules."""
import json, os, subprocess, sys
from pathlib import Path
here = Path(__file__).resolve().parent
repo = here.parents[1]
build = here / "build"
build.mkdir(exist_ok=True)
assets = repo / "src/assets/codeinjection"
jar = os.getenv("RPM_TOOL_JAR", repo.parent / "pw2-build-work/ctrmap/CTRMap.jar")
sys.path.insert(0,str(repo / "runtime/battle-type-hud"))
from rpm_read import read_rpm

# Call site, native callee (including Thumb bit), original instruction.
games = {
    "B": ("IRBO", (0x216e8b2,0x21cf749,"60f049ff"), (0x21c1dde,0x21f54e1,"33f07ffb"),
          (0x21c2ffe,0x2045ec0,"82f660ef"),0x2045b38,0x2045c04,None),
    "W": ("IRAO", (0x216e8d2,0x21cf761,"60f045ff"), (0x21c1df6,0x21f5501,"33f083fb"),
          (0x21c3016,0x2045ed8,"82f660ef"),0x2045b50,0x2045c1c,None),
    "B2": ("IREO", (0x2168804,0x21c618d,"5df0c2fc"), (0x21bb970,0x21f5c61,"3af076f9"),
           (0x21bce8a,0x204898d,"8bf67ffd"),0x204875d,0x20487d5,(0x21bcc20,0x204a951,"8df696fe")),
    "W2": ("IRDO", (0x2168844,0x21c61c5,"5df0befc"), (0x21bb9a8,0x21f5ca1,"3af07af9"),
           (0x21bcec2,0x20489b9,"8bf679fd"),0x2048789,0x2048801,(0x21bcc58,0x204a97d,"8df690fe")),
}
manifest = {}
for game,(code,select,preset,name,op,close,binding) in games.items():
    ov,caller = (36,12) if binding else (21,10)
    hooks = []
    flags = [f"-DSEQUEL={int(bool(binding))}",f"-DNATIVE_OPEN={op}",f"-DNATIVE_CLOSE={close}"]
    for key,overlay,hook in [('SELECT',caller,select),('PRESET',ov,preset),('NAME',ov,name),('BINDING',ov,binding)]:
        if hook:
            addr,target,expected = hook
            hooks.append(dict(overlay=overlay,address=addr,expected=expected))
            flags += [f"-D{key}=THUMB_BRANCH_LINK_{overlay}_0x{addr:x}",f"-DNATIVE_{'READ' if key=='NAME' else key}={target}"]
    elf = build / f"{game}.o"
    subprocess.run(["arm-none-eabi-gcc","-mthumb","-mcpu=arm946e-s","-Os","-ffreestanding","-fno-builtin","-Wall","-Werror",f"-fmacro-prefix-map={repo}=.",f"-fdebug-prefix-map={repo}=.",*flags,"-c",here/"banners.c","-o",elf],check=True)
    segments = "Segments:\n  - ID: 0\n    Name: ARM9\n    Type: EXECUTABLE\n" + "".join(
        f"  - ID: {i}\n    Name: {n}\n    Type: OVERLAY\n" for i,n in enumerate([ov,caller],1))
    meta = build / f"{game}.yml"
    meta.write_text(f"PMCGameID: {game}\nPMCModulePriority: 4\nPMCVersion: 1.0.0\n"+segments)
    esdb = build / f"{game}.esdb.yml"
    esdb.write_text(segments+"Symbols: []\n")
    dll = assets / f"VsBanners{game}.dll"
    subprocess.run(["java","-cp",jar,"rpm.cli.RPMTool","-i",elf,"--fourcc","DLXF","-o",dll,"--esdb",esdb,"--meta",meta,"--generate-relocations","--strip"],check=True)
    rpm = read_rpm(dll.read_bytes())
    assert {(r['module'],r['address'],r['type']) for r in rpm['relocations'] if r['module']!='base'} == {(str(h['overlay']),h['address'],'THUMB_BRANCH_LINK') for h in hooks}
    at = rpm['code'].index(b'VBS1')
    assert len(rpm['code']) >= at+1032
    manifest[game] = dict(code=code,hooks=hooks,offset=at,prefix=rpm["code"][:at].hex())
(assets/"vsBannersManifest.json").write_text(json.dumps(manifest,indent=2)+"\n")
