import { deepStrictEqual } from "node:assert";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import itemExpansion from "../assets/codeinjection/itemExpansionManifest.json";
import { installCodeInjectionPatch } from "../pokeweb/codeInjectionInstall";
import { applyCodeInjectionUpdates, getCodeInjectionUpdates, selectCodeInjectionUpdates } from "../pokeweb/codeInjectionUpdates";
import { expandBundledPmcWorkHeap } from "../pokeweb/pmcHeapRuntime";
import { getItemExpansionStatus, stageItemExpansion, uninstallItemExpansion } from "../pokeweb/itemExpansionModel";
import { battleLogSaveGuard } from "../pokeweb/battleLogSaveGuard";
import manifest from "../assets/codeinjection/cgearQuickActionsManifest.json";
import redux from "../assets/codeinjection/cgearQuickActionsReduxManifest.json";
import { readU16, writeU16, writeU32 } from "../nds/binary";
import { Folder } from "../nds/fnt";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { getCGearQuickActionsStatus, installCGearQuickActions, disableCGearQuickActions, removeCGearQuickActions } from "../pokeweb/cgearQuickActionsModel";
import { detectPmcInstallFromRom, installPmcBytes, listCodeInjectionDlls, stageCodeInjectionDll, configureBundledBgmRuntime, readBgmRuntimeConfig, removeStagedCodeInjectionDll, canRemoveStagedCodeInjectionDll } from "../pokeweb/pmcModel";
import { createNarcStore, type ProjectState } from "../pokeweb/projectStore";
import { getNarcFormats } from "../pokeweb/formats";
import { updateMartField } from "../pokeweb/martGrottoModel";
import { getRomFileBytes } from "../pokeweb/fileSystemModel";
import { isReduxRepel } from "../pokeweb/cgearReduxModel";
import { parseRpm, writeRpm } from "../pokeweb/rpm";
import { buttonFont, buttonItems, buttonNative } from "./cgearButtonsFixture";
import { ensureCGearButtons, hasUnappliedButtons, recoverCGearButtons } from "../pokeweb/cgearButtonsModel";
import { newButton } from "../cgearButtons/document";
import { buttonGraphics } from "../cgearButtons/nativeGraphics";
import { fingerprint } from "../cgearButtons/compiler";
import { ensureSystemShops, hydrateSystemShops } from "../pokeweb/systemShopsModel";
import { newShop, tmTestShop } from "../systemShops/document";
import { recover as recoverShops, ARCHIVE as SHOP_ARCHIVE } from "../systemShops/compiler";
import { encodeGen5TextBank } from "../pokeweb/text";
import { updateTextEntry } from "../pokeweb/textModel";
type Version = "W2" | "B2";
afterEach(() => vi.unstubAllGlobals());
function assets() {
  vi.stubGlobal("fetch", vi.fn(async (input: URL) => new Response(new Uint8Array(readFileSync(new URL(`../assets/codeinjection/${input.pathname.split("/").pop()}`, import.meta.url))))));
}
function makeProject(v: Version, bytes?: Uint8Array): ProjectState {
  if (!bytes) {
    const r = new NintendoDSRom(new Uint8Array(0x200));r.data.set(new TextEncoder().encode(manifest.games[v].idCode),12);
    r.arm9RamAddress = 0x02004000;writeU32(r.data,0x28,r.arm9RamAddress);r.arm9 = new Uint8Array(0xa0000);r.arm7 = new Uint8Array(4);
    r.files = Array.from({length:344}, () => new Uint8Array(4));r.filenames = new Folder();r.arm9OverlayTable = new Uint8Array(344*32);
    for(let id=0;id<344;id++) {writeU32(r.arm9OverlayTable,id*32,id);writeU32(r.arm9OverlayTable,id*32+24,id);}
    for(const mod of [12,36,79]) {
      const signatures = manifest.games[v].signatures.filter(s => s.module===String(mod));
      const base = Math.min(...signatures.map(s=>s.address)) & ~255;
      r.files[mod] = new Uint8Array(Math.max(...signatures.map(s=>s.address+s.expectedHex.length/2))-base);
      writeU32(r.arm9OverlayTable,mod*32+4,base);writeU32(r.arm9OverlayTable,mod*32+8,r.files[mod].length);
      for(const s of signatures) r.files[mod].set(Buffer.from(s.expectedHex,"hex"),s.address-base);
    }
    for(const s of manifest.games[v].signatures.filter(s=>s.module==="ARM9")) r.arm9.set(Buffer.from(s.expectedHex,"hex"),s.address-r.arm9RamAddress);
    const { shadow, daily } = battleLogSaveGuard(v);
    for (const site of [shadow, daily]) r.arm9.set(Buffer.from(site.expectedHex, "hex"), site.address - r.arm9RamAddress);
    const iconPointer=new DataView(r.arm9.buffer).getUint32(0x202672c-(v==='B2'?44:0)-r.arm9RamAddress,true)-r.arm9RamAddress;
    for(let item=0;item<639;item++){writeU16(r.arm9,iconPointer+item*4,0);writeU16(r.arm9,iconPointer+item*4+2,1);}
    const icons=new NARC(),iconArt=new Uint8Array(560),iconPalette=new Uint8Array(72);
    iconArt.set(new TextEncoder().encode('RGCN'));writeU32(iconArt,40,512);iconArt.fill(0x11,48);iconPalette.set(new TextEncoder().encode('RLCN'));icons.files=[iconArt,iconPalette];
    const pocketPointer=new DataView(r.arm9.buffer).getUint32(0x20088f8-r.arm9RamAddress,true)-r.arm9RamAddress;
    r.arm9.fill(0,pocketPointer,pocketPointer+639);r.arm9[pocketPointer+450]=4;
    for(let id=328;id<=425;id++)r.arm9[pocketPointer+id]=2;
    const font = new NARC();font.files=[new Uint8Array(4),buttonFont()];
    const scripts=new NARC();scripts.files=Array.from({length:1248},()=>new Uint8Array());
    scripts.files[1244]=new Uint8Array(readFileSync(new URL("./fixtures/cgear-pc-script.bin",import.meta.url)));
    scripts.files[1247]=new Uint8Array(readFileSync(new URL("./fixtures/cgear-shop-script.bin",import.meta.url)));
    const stock=new NARC(),counts=new NARC();stock.files=Array.from({length:6},()=>new Uint8Array([4,0,17,0]));counts.files=[new Uint8Array(6).fill(2)];
    const names=new NARC(),messages=new NARC();names.files=Array.from({length:483},()=>new Uint8Array());messages.files=Array.from({length:614},()=>new Uint8Array());
    for(const bank of [63,481,482]) names.files[bank]=encodeGen5TextBank([["0_0","",0]]);
    names.files[64]=encodeGen5TextBank(Array.from({length:639},(_,i)=>[`0_${i}`,i===93?'Heart Scale':`Item ${i}`,0]));
    messages.files[613]=encodeGen5TextBank(Array.from({length:35},(_,i)=>[`0_${i}`,`Text ${i}`,0]));
    r.files.push(buttonNative().save(),stock.save(),counts.save(),font.save(),buttonItems().save(),icons.save(),scripts.save(),names.save(),messages.save());
    const a=new Folder(),two=new Folder(),zero=new Folder(),eight=new Folder({files:["7","2","3"],firstId:344});
    zero.folders.push(["2",new Folder({files:["3","4","5"],firstId:347})]);
    zero.folders.push(["5",new Folder({files:["6"],firstId:350})]);
    zero.folders.push(["0",new Folder({files:["2","3"],firstId:351})]);
    two.folders.push(["8",eight]);a.folders.push(["2",two],["0",zero]);r.filenames.folders.push(["a",a]);
    bytes = r.save({filenames:r.filenames});
  }
  const r = new NintendoDSRom(bytes);
  return {originalRomBytes:bytes,session:{romName:"test",baseVersion:v,baseRom:"BW2",fairy:false,fileIds:{},blacklist:[]},
    romInfo:{title:"test",idCode:r.idCode,fileName:"test.nds",size:bytes.length},arm9:r.arm9,overlays:{},narcs:{},texts:{banks:{}},formats:{},trpokInfo:[],codeInjection:detectPmcInstallFromRom(r)};
}
function loadMartEditor(project: ProjectState): void {
  const rom = new NintendoDSRom(project.originalRomBytes!);
  for (const [name,path] of [["marts","a/2/8/2"],["mart_counts","a/2/8/3"]] as const) {
    const id=rom.fileId(path);
    project.narcs[name]=createNarcStore(name,path,id,new NARC(rom.files[id]));
  }
  project.formats.marts=getNarcFormats("BW2").marts;
  project.texts.banks.items=Array.from({length:639},(_,id)=>id?`Item ${id}`:"None");
}
function reduxProject(): ProjectState {
  const p = makeProject("W2"), rom = new NintendoDSRom(p.originalRomBytes!);
  const overlay = rom.loadArm9Overlays([36]).get(36)!, code = overlay.data.slice();
  const changed = redux.games.W2.signatures.find(s => s.label === "Native phenomenon generator")!;
  code.set(Buffer.from(changed.expectedHex, "hex"), changed.address - overlay.ramAddress);
  const scripts = new NARC(rom.getFileByName(redux.pcScript.archive));
  scripts.files[redux.pcScript.member] = new Uint8Array(readFileSync(new URL("./fixtures/cgear-redux-pc-script.bin", import.meta.url)));
  p.overlays[36] = code;
  p.fileSystem = { replacements: { [overlay.fileId]: code, [rom.fileId(redux.pcScript.archive)]: scripts.save() },
    additions: { "patches/ToggleRepel.dll": new Uint8Array(readFileSync(new URL("./fixtures/cgear-redux-toggle-repel.dll", import.meta.url))) } };
  return p;
}

describe("White 2 with modified phenomena and stock Repel", () => {
  it("installs the stock runtime while preserving the audited generator and PC script", async () => {
    const p = makeProject("W2"), rom = new NintendoDSRom(p.originalRomBytes!); assets();
    const overlay = rom.loadArm9Overlays([36]).get(36)!, code = overlay.data.slice();
    const changed = redux.games.W2.signatures.find(s => s.label === "Native phenomenon generator")!;
    code.set(Buffer.from(changed.expectedHex, "hex"), changed.address - overlay.ramAddress);
    p.overlays[36] = code;
    p.fileSystem = { replacements: { [overlay.fileId]: code }, additions: {} };
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ compatible: true, romProfile: "retail" });
    await installCGearQuickActions(p);
    const dll = p.fileSystem!.additions!["patches/CGearQuickActionsW2.dll"];
    deepStrictEqual(dll, new Uint8Array(readFileSync(new URL("../assets/codeinjection/CGearQuickActionsW2.dll", import.meta.url))));
    const exported = new NintendoDSRom(await exportModifiedRom(p));
    deepStrictEqual(exported.loadArm9Overlays([36]).get(36)!.data, code);
    deepStrictEqual(exported.getFileByName(manifest.pcScript.archive), rom.getFileByName(manifest.pcScript.archive));
    expect(getCGearQuickActionsStatus(makeProject("W2", exported.data)))
      .toMatchObject({ compatible: true, installed: true, enabled: true, romProfile: "retail" });
    p.overlays[36]![0x21a216a - overlay.ramAddress] ^= 1;
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ compatible: false, message: expect.stringContaining("Native phenomenon generator") });
  });
});

it("accepts the shipped legacy Following Pokémon core and rejects modified copies", async () => {
  const p = makeProject("W2");
  const path = "patches/PokewebFollowingCoreW2.dll";
  const legacy = new Uint8Array(readFileSync(new URL("./fixtures/cgear-following-core-v0.6.93.dll", import.meta.url)));
  p.fileSystem = { replacements: {}, additions: { [path]: legacy } };
  assets();
  expect(getCGearQuickActionsStatus(p)).toMatchObject({ compatible: true });
  await installCGearQuickActions(p);
  expect(new NintendoDSRom(await exportModifiedRom(p)).getFileByName(path)).toEqual(legacy);

  const changed = parseRpm(legacy, { allowedMagics: ["DLXF"] });
  changed.code[0] ^= 1;
  p.fileSystem!.additions![path] = writeRpm(changed, { ident: "DLXF" });
  expect(getCGearQuickActionsStatus(p)).toMatchObject({ compatible: false, message: expect.stringContaining(path) });
});

describe("White 2 Redux C-Gear adapter", () => {
  it("accepts the current verified Following Pokémon core with the Redux adapter", async () => {
    const p = reduxProject(); assets();
    const path = "patches/PokewebFollowingCoreW2.dll";
    p.fileSystem!.additions![path] = new Uint8Array(readFileSync(new URL("../assets/following/PokewebFollowingCoreW2.dll", import.meta.url)));
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ compatible: true, romProfile: "redux" });
    await installCGearQuickActions(p);
    expect(getCGearQuickActionsStatus(makeProject("W2", await exportModifiedRom(p))))
      .toMatchObject({ compatible: true, installed: true, romProfile: "redux" });
  });
  it("accepts the current White2Upgrade follower core", () => {
    const p = makeProject("W2");
    p.fileSystem = { replacements: {}, additions: { "patches/PokewebFollowingCoreW2.dll": new Uint8Array(readFileSync(new URL("../assets/following/white2upgrade/PokewebFollowingCoreW2.dll", import.meta.url))) } };
    expect(getCGearQuickActionsStatus(p).compatible).toBe(true);
  });
  it("selects the adapter automatically and preserves Redux code, PC script and repel DLL through export/reimport", async () => {
    const p = reduxProject(); assets();
    const rom = new NintendoDSRom(p.originalRomBytes!), scriptsId = rom.fileId(redux.pcScript.archive);
    const beforeCode = p.overlays[36]!.slice(), beforeScripts = p.fileSystem!.replacements[scriptsId]!.slice();
    const repel = p.fileSystem!.additions!["patches/ToggleRepel.dll"].slice();
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ compatible: true, romProfile: "redux", runtimeVersion: redux.version });
    await installCGearQuickActions(p);
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ installed: true, enabled: true, compatible: true, updateAvailable: false });
    const dll = p.fileSystem!.additions!["patches/CGearQuickActionsW2.dll"];
    expect(dll).toEqual(new Uint8Array(readFileSync(new URL("../assets/codeinjection/CGearQuickActionsReduxW2.dll", import.meta.url))));
    expect(parseRpm(dll, { allowedMagics: ["DLXF"] }).relocations.some(r => r.target.module === "36" && [0x21824bc, 0x21a0b2c].includes(r.target.address))).toBe(false);
    p.fileSystem!.additions!["patches/CGearQuickActionsW2.dll"] = new Uint8Array(readFileSync(new URL("./fixtures/cgear-quick-actions-v0.5.7/CGearQuickActionsReduxW2.dll", import.meta.url)));
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ compatible: true, updateAvailable: true, romProfile: "redux" });
    await installCGearQuickActions(p);
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ compatible: true, updateAvailable: false, romProfile: "redux" });
    const exported = new NintendoDSRom(await exportModifiedRom(p));
    deepStrictEqual(exported.getFileByName("patches/ToggleRepel.dll"), repel);
    expect(exported.loadArm9Overlays([36]).get(36)!.data).toEqual(beforeCode);
    deepStrictEqual(exported.getFileByName(redux.pcScript.archive), beforeScripts);
    const reopened = makeProject("W2", exported.data);
    expect(getCGearQuickActionsStatus(reopened)).toMatchObject({ compatible: true, installed: true, enabled: true, updateAvailable: false, romProfile: "redux" });
    await installCGearQuickActions(reopened);
    expect(reopened.fileSystem?.additions?.["patches/CGearQuickActionsW2.dll"]).toBeUndefined();
    disableCGearQuickActions(p); expect(getCGearQuickActionsStatus(p).enabled).toBe(false);
    deepStrictEqual(p.fileSystem!.additions!["patches/ToggleRepel.dll"], repel);
    await installCGearQuickActions(p); removeCGearQuickActions(p);
    deepStrictEqual(p.fileSystem!.additions!["patches/ToggleRepel.dll"], repel);
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ installed: false, compatible: true, romProfile: "redux" });
  });
  it("accepts the audited repel implementation by content and rejects changed instructions, imports and duplicate owners", async () => {
    const p = reduxProject(), path = "patches/ToggleRepel.dll", original = p.fileSystem!.additions![path]; assets();
    const rpm = parseRpm(original, { allowedMagics: ["DLXF"] }); expect(isReduxRepel(rpm)).toBe(true);
    rpm.code[0] ^= 1; expect(isReduxRepel(rpm)).toBe(false);
    p.fileSystem!.additions![path] = writeRpm(rpm, { ident: "DLXF" });
    await expect(installCGearQuickActions(p)).rejects.toThrow(/Conflicting/u);
    const changedImport = parseRpm(original, { allowedMagics: ["DLXF"] }); changedImport.symbols[3]!.address ^= 2;
    expect(isReduxRepel(changedImport)).toBe(false);
    p.fileSystem!.additions![path] = original;
    p.fileSystem!.additions!["patches/Duplicate.dll"] = original;
    await expect(installCGearQuickActions(p)).rejects.toThrow(/Conflicting/u);
  });
  it("blocks unknown Redux encounter branches, foreign hooks and altered PC scripts", async () => {
    const p = reduxProject(); assets(); const rom = new NintendoDSRom(p.originalRomBytes!), ov = rom.loadArm9Overlays([36]).get(36)!;
    p.overlays[36]![0x21a216a - ov.ramAddress] ^= 1;
    await expect(installCGearQuickActions(p)).rejects.toThrow(/phenomenon generator/u);
    const q = reduxProject(), qr = new NintendoDSRom(q.originalRomBytes!), id = qr.fileId(redux.pcScript.archive);
    const script = new NARC(q.fileSystem!.replacements[id]!); script.files[1244]![100] ^= 1; q.fileSystem!.replacements[id] = script.save();
    await expect(installCGearQuickActions(q)).rejects.toThrow(/PC storage script/u);
    const r = reduxProject(), foreign = parseRpm(r.fileSystem!.additions!["patches/ToggleRepel.dll"], { allowedMagics: ["DLXF"] });
    foreign.code[2] ^= 1; r.fileSystem!.additions!["patches/Foreign.dll"] = writeRpm(foreign, { ident: "DLXF" });
    await expect(installCGearQuickActions(r)).rejects.toThrow(/Conflicting/u);
  });
  it("requires the matching repel owner when updating an installed Redux adapter", async () => {
    const p = reduxProject(); assets(); await installCGearQuickActions(p);
    delete p.fileSystem!.additions!["patches/ToggleRepel.dll"];
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ compatible: false, installed: true, message: expect.stringContaining("matching Redux repel") });
    await expect(installCGearQuickActions(p)).rejects.toThrow(/matching Redux repel/u);
  });
});
// Actual pre-dial archives contain eight cell/animation sequences.
function legacyControls(arc:NARC){
  const cells=arc.files[2],anim=arc.files[3],c=new Uint8Array(240),a=new Uint8Array(272);
  c.set(cells.subarray(0,176));c.set(cells.subarray(192,256),176);writeU16(c,24,8);writeU32(c,8,c.length);writeU32(c,20,c.length-16);
  a.set(anim.subarray(0,176));a.set(anim.subarray(192,256),176);a.set(anim.subarray(264,296),240);
  writeU16(a,24,8);writeU16(a,26,8);writeU32(a,32,152);writeU32(a,36,216);writeU32(a,8,a.length);writeU32(a,20,a.length-16);
  arc.files[2]=c;arc.files[3]=a;arc.files[0][47]=0;
  const metadata=JSON.parse(new TextDecoder().decode(arc.files[13]));delete metadata.nativeGraphics.skinDial;arc.files[13]=new TextEncoder().encode(JSON.stringify(metadata));
  writeU32(arc.files[0],24,fingerprint(new Uint8Array(arc.files.slice(1,12).flatMap(b=>Array.from(b)))));
}
describe.each(["W2","B2"] as const)("C-Gear Quick Actions %s", v => {
  it("guards Item Expansion installs and exports from an incompatible Battle Log binary", async () => {
    const source = makeProject(v);
    assets();
    const rom = new NintendoDSRom(source.originalRomBytes!);
    const pockets = new NARC();
    pockets.files = [new Uint8Array(639)];
    const p = makeProject(v, rom.save({ addedFiles: [{ path: "a/2/2/8", bytes: pockets.save() }] }));
    const fileName = v === "W2" ? "White2UpgradeBattleLog.dll" : "Black2UpgradeBattleLog.dll";
    const current = new Uint8Array(readFileSync(new URL(`../assets/codeinjection/${fileName}`, import.meta.url)));
    const incompatible = current.slice(0, -4);
    const path = `patches/${fileName}`;
    p.fileSystem = { replacements: {}, additions: { [path]: incompatible } };
    await expect(installCodeInjectionPatch(p, stageItemExpansion)).rejects.toThrow(/Update Trainer Battle Log/u);
    expect(getItemExpansionStatus(p).installed).toBe(false);
    p.fileSystem.additions![path] = current;
    await installCodeInjectionPatch(p, stageItemExpansion);

    p.fileSystem.additions![path] = incompatible;
    await expect(exportModifiedRom(p)).rejects.toThrow(/Update Trainer Battle Log/u);
    p.fileSystem.additions![path] = current;
    uninstallItemExpansion(p);
    expect(p.fileSystem.additions![battleLogSaveGuard(v).path]).toBeDefined();
  });

  it.each(["Item Expansion first", "C-Gear first"])("co-installs both patches with %s and reopens the exported ROM", async order => {
    const p = makeProject(v); assets();
    const rom = new NintendoDSRom(p.originalRomBytes!);
    const pockets = new NARC(); pockets.files = [new Uint8Array(639)];
    const newRom = rom.save({ addedFiles: [{ path: "a/2/2/8", bytes: pockets.save() }] });
    const project = makeProject(v, newRom);
    const installItems = () => installCodeInjectionPatch(project, stageItemExpansion);
    if (order === "Item Expansion first") {
      await installItems();
      await installCGearQuickActions(project);
    } else {
      await installCGearQuickActions(project);
      await installItems();
    }
    updateTextEntry(project, "message_texts", 64, 700, "Test Expansion Item");
    expect(getCGearQuickActionsStatus(project)).toMatchObject({ compatible: true, installed: true });
    const path = `patches/${itemExpansion.games[v].dlls.core.fileName}`;
    const bytes = project.fileSystem!.additions![path];
    // The catalog is mutable, but changing anything else in the bundled module
    // still leaves its Bag hooks subject to the ordinary conflict check.
    const changed = bytes.slice();
    changed[changed.length - 1] ^= 1;
    project.fileSystem!.additions![path] = changed;
    expect(getCGearQuickActionsStatus(project)).toMatchObject({ compatible: false, message: expect.stringContaining(path) });
    project.fileSystem!.additions![path] = bytes;
    const reopened = makeProject(v, await exportModifiedRom(project));
    const exported = new NintendoDSRom(reopened.originalRomBytes!, { fileData: "view" });
    const core = parseRpm(exported.getFileByName(path), { allowedMagics: ["DLXF"] });
    const catalog = Buffer.from(core.code).indexOf("PWIC");
    expect(catalog).toBeGreaterThanOrEqual(0);
    const catalogHash = core.symbols.find(symbol => symbol.address === catalog && (symbol.attributes & 1))?.nameHash;
    expect(catalogHash).toBeDefined();
    for (const part of ["bag", "battleBag", "field"] as const) {
      const overlay = parseRpm(exported.getFileByName(`patches/${itemExpansion.games[v].dlls[part].fileName}`), { allowedMagics: ["DLXF"] });
      expect(Buffer.from(overlay.code).includes("PWIC")).toBe(false);
      expect(overlay.relocations.some(({ sourceSymbolIndex }) => {
        const symbol = overlay.symbols[sourceSymbolIndex];
        return (symbol.attributes & 2) && symbol.address === catalogHash;
      })).toBe(true);
    }
    expect(getCGearQuickActionsStatus(reopened)).toMatchObject({ compatible: true, installed: true, enabled: true });
    await installCGearQuickActions(reopened);
  });
  it("requires updating a legacy C-Gear shop runtime before installing Item Expansion", async () => {
    const p = makeProject(v); assets();
    p.fileSystem = { replacements: {}, additions: {
      [`patches/CGearQuickActions${v}.dll`]: new Uint8Array(readFileSync(new URL(`./fixtures/cgear-quick-actions-v0.5.7/CGearQuickActions${v}.dll`, import.meta.url))),
    } };
    const reopened = makeProject(v, await exportModifiedRom(p));
    expect(getItemExpansionStatus(reopened)).toMatchObject({ compatible: false, message: expect.stringContaining("Update C-Gear") });
    await expect(stageItemExpansion(reopened)).rejects.toThrow(/Update C-Gear/u);
  });
  it("repairs a missing field companion atomically and rejects a changed companion", async () => {
    const p = makeProject(v); assets(); await installCGearQuickActions(p);
    const path = `patches/${manifest.games[v].field.fileName}`;
    delete p.fileSystem!.additions![path];
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ installed: true, compatible: true, updateAvailable: true });
    await installCGearQuickActions(p);
    expect(getCGearQuickActionsStatus(p).updateAvailable).toBe(false);
    p.fileSystem!.additions![path] = p.fileSystem!.additions![path].slice();
    p.fileSystem!.additions![path][32] ^= 1;
    const before = structuredClone(p);
    await expect(installCGearQuickActions(p)).rejects.toThrow(/Conflicting/u);
    deepStrictEqual(structuredClone(p), before);
  });
  it("accepts the verified Following Pokémon event hooks but rejects altered or overlapping modules", async () => {
    const p = makeProject(v); assets();
    const directory = v === "W2" ? "" : "black2/";
    const core = new Uint8Array(readFileSync(new URL(`../assets/following/${directory}PokewebFollowingCore${v}.dll`, import.meta.url)));
    const path = `patches/PokewebFollowingCore${v}.dll`;
    p.fileSystem = { replacements: {}, additions: { [path]: core } };
    expect(getCGearQuickActionsStatus(p).compatible).toBe(true);
    await installCGearQuickActions(p);
    const reopened = makeProject(v, await exportModifiedRom(p));
    expect(getCGearQuickActionsStatus(reopened)).toMatchObject({ compatible: true, installed: true, enabled: true });
    const changed = core.slice(); changed[changed.length - 1] ^= 1;
    p.fileSystem!.additions![path] = changed;
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ compatible: false, message: expect.stringContaining("Conflicting") });
    p.fileSystem!.additions![path] = core;
    const other = parseRpm(core, { allowedMagics: ["DLXF"] });
    other.relocations.find(r => r.target.module === "ARM9" && r.target.address === 0x02016cf8)!.target.address = 0x02016cb4;
    p.fileSystem!.additions!["patches/ForeignEvent.dll"] = writeRpm(other, { ident: "DLXF" });
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ compatible: false, message: expect.stringContaining("ForeignEvent.dll") });
  });
  // 0.5.5/0.5.6 share the System Shop hook layout; 0.5.4 predates it.
  it.each([['0.5.4'],['0.5.5','0.5.6','0.5.7']].map(versions=>({versions})))('upgrades $versions and preserves an optional System Shop through apply, export, disable and re-enable',async ({versions})=>{
    const p=makeProject(v);assets();await installCGearQuickActions(p);
    const path=`patches/CGearQuickActions${v}.dll`;
    for(const previousVersion of versions){
      p.fileSystem!.additions![path]=new Uint8Array(readFileSync(new URL(`./fixtures/cgear-quick-actions-v${previousVersion}/CGearQuickActions${v}.dll`,import.meta.url)));
      if(previousVersion!=='0.5.4')p.fileSystem!.additions![SHOP_ARCHIVE]=new Uint8Array(readFileSync(new URL('./fixtures/cgear-quick-actions-v0.5.5/shops.narc',import.meta.url)));
      expect(getCGearQuickActionsStatus(p),previousVersion).toMatchObject({installed:true,compatible:true,updateAvailable:true});
    }
    const d=ensureCGearButtons(p).document,b=newButton(d,"systemShop");b.flag={id:42,when:"clear"};d.buttons.push(b);
    expect(d.buttons).toHaveLength(7);await installCGearQuickActions(p);
    expect(getCGearQuickActionsStatus(p)).toMatchObject({compatible:true,updateAvailable:false});
    const reopened=makeProject(v,await exportModifiedRom(p));
    expect(getCGearQuickActionsStatus(reopened)).toMatchObject({installed:true,compatible:true,enabled:true});
    expect(reopened.cgearButtons!.document).toEqual(d);
    disableCGearQuickActions(reopened);await installCGearQuickActions(reopened);
    expect(reopened.cgearButtons!.applied).toEqual(d);
  });
  it('checks native Pokémart stock only when the applied picker includes it',async()=>{
    const p=makeProject(v);assets();
    const buttons=ensureCGearButtons(p).document;buttons.buttons.push(newButton(buttons,'systemShop'));
    const shops=ensureSystemShops(p);shops.document.shops.push(newShop(shops.document));shops.document.includePokemart=false;
    const rom=new NintendoDSRom(p.originalRomBytes!),id=rom.fileId(manifest.shopInventory.archive),stock=new NARC(rom.files[id]);
    stock.files[0]=new Uint8Array(46*2);for(let i=0;i<46;i++)writeU16(stock.files[0],i*2,4);
    p.fileSystem={replacements:{[id]:stock.save()}};
    await installCGearQuickActions(p,{applySystemShops:true});
    expect(p.systemShops!.applied!.includePokemart).toBe(false);
    delete p.systemShops!.document.includePokemart;
    await installCGearQuickActions(p); // A pending toggle does not change the runtime yet.
    const before=structuredClone(p.fileSystem);
    await expect(installCGearQuickActions(p,{applySystemShops:true})).rejects.toThrow(/Pokémart stock 0/);
    expect(p.systemShops!.applied!.includePokemart).toBe(false);
    deepStrictEqual(p.fileSystem,before);
  });
  it('applies custom currency shops atomically and preserves drafts through ROM export/reopening',async()=>{
    const p=makeProject(v);assets();const buttons=ensureCGearButtons(p).document;buttons.buttons.push(newButton(buttons,'systemShop'));
    const state=ensureSystemShops(p);state.document.shops.push(tmTestShop(state.document));
    state.document.includePokemart=false;
    state.document.shops[0].inventory[1].condition={badges:2,flag:{id:3000,state:"set"}};
    await installCGearQuickActions(p,{applySystemShops:true});
    expect(state.applied).toBeUndefined(); // Staging replaces the state only on success.
    expect(p.systemShops!.applied).toEqual(p.systemShops!.document);
    p.systemShops!.document.shops[0].inventory[0].cost=25;
    delete p.systemShops!.document.includePokemart;
    p.systemShops!.document.shops[0].inventory[1].condition!.flag!.state="clear";
    const applied=structuredClone(p.systemShops!.applied);
    await installCGearQuickActions(p);
    expect(p.systemShops!.applied).toEqual(applied);
    expect(p.systemShops!.applied!.includePokemart).toBe(false);
    const exported=await exportModifiedRom(p),reopened=makeProject(v,exported),rom=new NintendoDSRom(exported);
    await installCGearQuickActions(reopened);
    hydrateSystemShops(reopened,rom);
    expect(reopened.systemShops).toEqual(p.systemShops);
    deepStrictEqual(recoverShops(rom.files[rom.fileId(SHOP_ARCHIVE)]).applied, applied);
    const before={fs:structuredClone(p.fileSystem),arm:p.arm9.slice(),applied:structuredClone(p.systemShops!.applied)};
    p.systemShops!.document.shops[0].currency=450;
    await expect(installCGearQuickActions(p,{applySystemShops:true})).rejects.toThrow(/stackable/);
    deepStrictEqual(p.fileSystem, before.fs);deepStrictEqual(p.arm9, before.arm);expect(p.systemShops!.applied).toEqual(before.applied);
    p.systemShops!.document.shops[0].currency=93;
    await installCGearQuickActions(p,{applySystemShops:true});
    expect(p.systemShops!.applied!.shops[0].inventory[0].cost).toBe(25);
    expect(p.systemShops!.applied!.includePokemart).toBeUndefined();
    disableCGearQuickActions(p);await installCGearQuickActions(p);
    expect(p.systemShops!.applied!.shops[0].inventory[0].cost).toBe(25);
    const archive=p.fileSystem!.additions![SHOP_ARCHIVE];archive[archive.length-1]^=1;
    expect(getCGearQuickActionsStatus(p).compatible).toBe(false);
    const damaged=archive.slice();
    await expect(installCGearQuickActions(p)).rejects.toThrow();
    deepStrictEqual(p.fileSystem!.additions![SHOP_ARCHIVE], damaged);
  });
  it('accepts authored general-store stock and prices without replacing them',async()=>{
    const p=makeProject(v);assets();const r=new NintendoDSRom(p.originalRomBytes!);
    const stockId=r.fileId('a/2/8/2'),itemsId=r.fileId('a/0/2/4');
    const stock=new NARC(r.files[stockId]),items=new NARC(r.files[itemsId]);
    writeU16(stock.files[0],0,18);writeU16(items.files[18],0,73);
    p.fileSystem={replacements:{[stockId]:stock.save(),[itemsId]:items.save()},additions:{}};
    const before=structuredClone(p.fileSystem.replacements);
    const d=ensureCGearButtons(p).document;d.buttons.push(newButton(d,'systemShop'));
    await installCGearQuickActions(p);
    for(const id of [stockId,itemsId])deepStrictEqual(p.fileSystem!.replacements[id], before[id]);
  });
  it('accepts padded native stock alongside a sixteen-item custom shop',async()=>{
    const p=makeProject(v);assets();const rom=new NintendoDSRom(p.originalRomBytes!);
    const id=rom.fileId('a/2/8/2'),stock=new NARC(rom.files[id]);
    const padded=new Uint8Array(40);padded.set(stock.files[2]);stock.files[2]=padded;
    p.fileSystem={replacements:{[id]:stock.save()},additions:{}};
    const before=p.fileSystem.replacements[id].slice();
    const doc=ensureCGearButtons(p).document;doc.buttons.push(newButton(doc,'systemShop'));
    const shops=ensureSystemShops(p).document,shop=newShop(shops);
    shop.name='General Shop';shop.currency=0;
    const inventory:[number,number,number][]=[
      [4,5,0],[3,15,1],[2,30,5],[15,50,5],[10,50,5],[17,10,0],[26,30,1],[25,60,3],
      [24,100,5],[23,120,7],[28,50,1],[29,100,5],[27,40,1],[40,40,1],[41,70,5],[78,55,0],
    ];
    shop.inventory=inventory.map(([item,cost,badges])=>({item,cost,...(badges?{condition:{badges}}:{})}));
    shops.shops.push(shop);
    await installCGearQuickActions(p,{applySystemShops:true});
    deepStrictEqual(p.fileSystem.replacements[id],before);
    expect(p.systemShops!.applied!.shops[0]).toEqual(shop);
    expect(getCGearQuickActionsStatus(p).enabled).toBe(true);
  });
  it('validates pending mart edits and preserves them through export and reopening',async()=>{
    const p=makeProject(v);assets();loadMartEditor(p);
    const doc=ensureCGearButtons(p).document;doc.buttons.push(newButton(doc,'systemShop'));
    updateMartField(p,2,'item_2','Item 18');
    expect(p.narcs.mart_counts!.rawFiles[0][2]).toBe(3);
    expect(p.narcs.marts!.rawFiles[2].length).toBe(4); // Not serialized yet.
    const before=structuredClone(p.narcs);
    await installCGearQuickActions(p);
    deepStrictEqual(structuredClone(p.narcs),before); // Validation must not flush unrelated edits.
    const bytes=await exportModifiedRom(p),rom=new NintendoDSRom(bytes);
    const stock=new NARC(rom.getFileByName('a/2/8/2')).files[2];
    expect([0,2,4].map(offset=>readU16(stock,offset))).toEqual([4,17,18]);
    expect(new NARC(rom.getFileByName('a/2/8/3')).files[0][2]).toBe(3);
    const reopened=makeProject(v,bytes);
    await installCGearQuickActions(reopened);
    loadMartEditor(reopened);updateMartField(reopened,2,'item_2','None');
    expect(reopened.narcs.mart_counts!.rawFiles[0][2]).toBe(2);
    const pending=structuredClone(reopened.narcs);
    await installCGearQuickActions(reopened);
    deepStrictEqual(structuredClone(reopened.narcs),pending);
  });
  it.each([
    ['odd-length',/Mart stock 4 has an odd inventory size of 5 bytes/],
    ['empty-inventory',/Pokémart stock 4: item count is 0; supported range is 1–45/],
    ['oversized-count',/Pokémart stock 4: item count is 46; supported range is 1–45/],
    ['missing-inventory',/Pokémart stock 4: inventory file is missing \(item count 2\)/],
  ] as const)('reports %s stock with its actual count or size without staging changes',async(kind,message)=>{
    const p=makeProject(v);assets();const rom=new NintendoDSRom(p.originalRomBytes!);
    const stockId=rom.fileId('a/2/8/2'),countsId=rom.fileId('a/2/8/3');
    const stock=new NARC(rom.files[stockId]),counts=new NARC(rom.files[countsId]);
    if(kind==='empty-inventory')stock.files[4]=new Uint8Array();
    else if(kind==='oversized-count'){
      stock.files[4]=new Uint8Array(46*2);
      for(let i=0;i<46;i++)writeU16(stock.files[4],i*2,4);
    }
    else if(kind==='missing-inventory')stock.files=stock.files.slice(0,4);
    else {const data=new Uint8Array(5);data.set(stock.files[4]);stock.files[4]=data;}
    p.fileSystem={replacements:{[stockId]:stock.save(),[countsId]:counts.save()},additions:{}};
    const doc=ensureCGearButtons(p).document;doc.buttons.push(newButton(doc,'systemShop'));
    const before=structuredClone({fs:p.fileSystem,arm:p.arm9,modules:p.codeInjection});
    await expect(installCGearQuickActions(p)).rejects.toThrow(message);
    deepStrictEqual({fs:p.fileSystem,arm:p.arm9,modules:p.codeInjection},before);
  });
  it.each(['stale-19','too-small','zero','too-large','missing','shorter-inventory','padding','gaps','appended-shop'] as const)('automatically syncs %s counts from inventory and persists them',async(kind)=>{
    const p=makeProject(v);assets();const rom=new NintendoDSRom(p.originalRomBytes!);
    const stockId=rom.fileId('a/2/8/2'),countsId=rom.fileId('a/2/8/3');
    const stock=new NARC(rom.files[stockId]),counts=new NARC(rom.files[countsId]);
    let expected=2;
    if(kind==='stale-19'){
      stock.files[4]=new Uint8Array(36);
      for(let i=0;i<18;i++)writeU16(stock.files[4],i*2,4);
      counts.files[0][4]=19;expected=18;
    }else if(kind==='too-small')counts.files[0][4]=1;
    else if(kind==='zero')counts.files[0][4]=0;
    else if(kind==='too-large')counts.files[0][4]=255;
    else if(kind==='missing')counts.files[0]=counts.files[0].slice(0,4);
    else if(kind==='shorter-inventory'){stock.files[4]=stock.files[4].slice(0,2);expected=1;}
    else if(kind==='padding'){const data=new Uint8Array(40);data.set(stock.files[4]);stock.files[4]=data;counts.files[0][4]=19;}
    else if(kind==='gaps'){
      stock.files[4]=new Uint8Array([0,0,17,0,0,0,4,0,17,0,0,0]);
      counts.files[0][4]=1;
      expected=3;
    }
    else stock.files.push(new Uint8Array([4,0,0,0]));
    p.fileSystem={replacements:{[stockId]:stock.save(),[countsId]:counts.save()},additions:{}};
    const stockBefore=p.fileSystem.replacements[stockId].slice();
    const doc=ensureCGearButtons(p).document;
    if(kind!=='appended-shop')doc.buttons.push(newButton(doc,'systemShop'));
    await installCGearQuickActions(p);
    const synced=new NARC(getRomFileBytes(p,rom,countsId)).files[0];
    expect(synced[4]).toBe(expected);
    if(kind==='appended-shop'){expect(synced.length).toBe(7);expect(synced[6]).toBe(1);}
    if(kind!=='gaps')deepStrictEqual(getRomFileBytes(p,rom,stockId),stockBefore);
    const output=await exportModifiedRom(p),reopened=makeProject(v,output),saved=new NintendoDSRom(output);
    expect(new NARC(saved.getFileByName('a/2/8/3')).files[0][4]).toBe(expected);
    if(kind==='gaps'){
      const packed=new Uint8Array([17,0,4,0,17,0,0,0,0,0,0,0]);
      expect(new NARC(saved.getFileByName('a/2/8/2')).files[4]).toEqual(packed);
      expect(new NARC(getRomFileBytes(p,rom,stockId)).files[4]).toEqual(packed);
    }
    await installCGearQuickActions(reopened);
    expect(reopened.fileSystem?.replacements[stockId]).toBeUndefined();
    expect(getCGearQuickActionsStatus(reopened).enabled).toBe(true);
  });
  it('commits loaded stock and count repairs only after successful staging',async()=>{
    const p=makeProject(v);assets();await installCGearQuickActions(p);loadMartEditor(p);
    p.narcs.marts!.rawFiles[4]=new Uint8Array([4,0,0,0,17,0,0,0,4,0]);
    p.narcs.mart_counts!.rawFiles[0][4]=19;
    updateMartField(p,2,'item_2','Item 18');
    const doc=ensureCGearButtons(p).document;doc.buttons.push(newButton(doc,'systemShop'));
    const before=structuredClone({narcs:p.narcs,fs:p.fileSystem,arm:p.arm9,modules:p.codeInjection,applied:p.cgearButtons!.applied});
    vi.stubGlobal('fetch',vi.fn(async()=>new Response(new Uint8Array([1,2]))));
    await expect(installCGearQuickActions(p)).rejects.toThrow(/integrity check/);
    deepStrictEqual(structuredClone({narcs:p.narcs,fs:p.fileSystem,arm:p.arm9,modules:p.codeInjection,applied:p.cgearButtons!.applied}),before);
    assets();await installCGearQuickActions(p);
    expect(p.narcs.mart_counts!.rawFiles[0][4]).toBe(3);
    expect(p.narcs.mart_counts!.dirty.has(0)).toBe(true);
    expect(p.narcs.marts!.rawFiles[4]).toEqual(new Uint8Array([4,0,17,0,4,0,0,0,0,0]));
    expect(p.narcs.marts!.dirty.has(4)).toBe(true);
    deepStrictEqual(p.narcs.marts!.rawFiles[2],before.narcs.marts!.rawFiles[2]);
    deepStrictEqual(p.narcs.marts!.records.get(2),before.narcs.marts!.records.get(2));
  });
  it('preserves a mart edit made while the C-Gear bundle is loading',async()=>{
    const p=makeProject(v);assets();await installCGearQuickActions(p);loadMartEditor(p);
    const doc=ensureCGearButtons(p).document;doc.buttons.push(newButton(doc,'systemShop'));
    const before=structuredClone({fs:p.fileSystem,arm:p.arm9,modules:p.codeInjection,applied:p.cgearButtons!.applied});
    let edited=false;
    vi.stubGlobal('fetch',vi.fn(async(input:URL)=>{
      if(!edited){edited=true;updateMartField(p,4,'item_2','Item 18');}
      return new Response(new Uint8Array(readFileSync(new URL(`../assets/codeinjection/${input.pathname.split('/').pop()}`,import.meta.url))));
    }));
    await expect(installCGearQuickActions(p)).rejects.toThrow(/mart inventories changed while staging/);
    expect(p.narcs.mart_counts!.rawFiles[0][4]).toBe(3);
    expect(p.narcs.marts!.records.get(4)!.raw!.item_2).toBe(18);
    deepStrictEqual(structuredClone({fs:p.fileSystem,arm:p.arm9,modules:p.codeInjection,applied:p.cgearButtons!.applied}),before);
  });
  it('rejects invalid pending stock without changing the working project',async()=>{
    const p=makeProject(v);assets();loadMartEditor(p);
    updateMartField(p,2,'item_0','Item 18');
    p.narcs.marts!.records.get(2)!.raw!.item_0=65535;
    const doc=ensureCGearButtons(p).document;doc.buttons.push(newButton(doc,'systemShop'));
    const before=structuredClone({narcs:p.narcs,fs:p.fileSystem,arm:p.arm9,modules:p.codeInjection});
    await expect(installCGearQuickActions(p)).rejects.toThrow(/stock 2.*invalid item/);
    deepStrictEqual(structuredClone({narcs:p.narcs,fs:p.fileSystem,arm:p.arm9,modules:p.codeInjection}),before);
  });
  it.each(['script','item','native'] as const)('rejects incompatible shop %s atomically',async(kind)=>{
    const p=makeProject(v);assets();await installCGearQuickActions(p);
    const r=new NintendoDSRom(p.originalRomBytes!),d=ensureCGearButtons(p).document;d.buttons.push(newButton(d,'systemShop'));
    if(kind==='native'){
      const s=manifest.games[v].signatures.find(s=>s.label==='Native Buy state machine and cleanup')!,o=r.loadArm9Overlays([36]).get(36)!;
      p.overlays[36]=o.data.slice();p.overlays[36]![s.address-o.ramAddress]^=1;
    }else{
      const id=r.fileId(kind==='script'?'a/0/5/6':'a/2/8/2'),a=new NARC(r.files[id]);
      if(kind==='script')a.files[1247][24]^=1;else writeU16(a.files[0],0,65535);
      p.fileSystem!.replacements[id]=a.save();
    }
    const before={fs:structuredClone(p.fileSystem),applied:structuredClone(p.cgearButtons!.applied),arm:p.arm9.slice()};
    await expect(installCGearQuickActions(p)).rejects.toThrow();
    deepStrictEqual(p.fileSystem, before.fs);expect(p.cgearButtons!.applied).toEqual(before.applied);deepStrictEqual(p.arm9, before.arm);
  });
  it('upgrades 0.3.6 graphics and shares mute without changing music mappings or shortcut preference',async()=>{
    const p=makeProject(v);assets();await installCGearQuickActions(p);
    const mapping={targetSequenceId:1,streamId:2,originalSequenceFileId:3,shadowFileId:4,streamFileId:5};
    stageCodeInjectionDll(p,`BgmToggle${v}.dll`,await configureBundledBgmRuntime(v,{shortcutEnabled:false,mappings:[mapping]}));
    const arc=new NARC(p.fileSystem!.additions![manifest.archivePath]);legacyControls(arc);const backup=new NARC(arc.files[14]),oldGraphics=buttonGraphics(backup,undefined,true,true,3),metadata=JSON.parse(new TextDecoder().decode(arc.files[13]));metadata.nativeGraphics.version=3;delete metadata.nativeGraphics.muteControl;metadata.nativeGraphics.packedFingerprint=fingerprint(oldGraphics.save());arc.files[13]=new TextEncoder().encode(JSON.stringify(metadata));arc.files[0][46]=0;const h=arc.files[0];writeU32(h,28,fingerprint(new Uint8Array([...h.subarray(0,28),...h.subarray(32)])));const old=arc.save();
    p.fileSystem!.additions![manifest.archivePath]=old;
    p.fileSystem!.additions![`patches/CGearQuickActions${v}.dll`]=new Uint8Array(readFileSync(new URL(`./fixtures/cgear-quick-actions-v0.3.6/CGearQuickActions${v}.dll`,import.meta.url)));
    p.cgearButtons=recoverCGearButtons(old);const design=structuredClone(p.cgearButtons.document);
    const r=new NintendoDSRom(p.originalRomBytes!),id=r.fileId('a/2/8/7'),native=new NARC(p.fileSystem!.replacements[id]),prior=buttonGraphics(backup,undefined,true,true,3);
    native.files[16]=prior.files[0];native.files[17]=prior.files[1];p.fileSystem!.replacements[id]=native.save();
    expect(getCGearQuickActionsStatus(p)).toMatchObject({compatible:true,updateAvailable:true});
    await installCGearQuickActions(p);expect(p.cgearButtons.document).toEqual(design);
    const music=p.fileSystem!.additions![`patches/BgmToggle${v}.dll`];
    expect(readBgmRuntimeConfig(music)).toMatchObject({shortcutEnabled:false,mappings:[mapping]});
    const rpm=parseRpm(music,{allowedMagics:['DLXF']});expect(rpm.symbols.some(s=>s.nameHash===0x55872599&&(s.attributes&1))).toBe(true);
    expect(new NARC(p.fileSystem!.additions![manifest.archivePath]).files[0][46]).toBe(1);
    expect(getCGearQuickActionsStatus(p)).toMatchObject({compatible:true,updateAvailable:false});
    expect(canRemoveStagedCodeInjectionDll(p,`patches/BgmToggle${v}.dll`)).toBe(false);
    expect(()=>removeStagedCodeInjectionDll(p,`patches/BgmToggle${v}.dll`)).toThrow(/shared music runtime/);
    disableCGearQuickActions(p);deepStrictEqual(p.fileSystem!.additions![`patches/BgmToggle${v}.dll`], music);
  });
  it('updates the previous runtime and persists an authored Pokéradar button through export',async()=>{
    const p=makeProject(v);assets();await installCGearQuickActions(p);
    const path=`patches/CGearQuickActions${v}.dll`;
    p.fileSystem!.additions![path]=new Uint8Array(readFileSync(new URL(`./fixtures/cgear-quick-actions-v0.3.5/CGearQuickActions${v}.dll`,import.meta.url)));
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ installed:true,compatible:true,updateAvailable:true });
    const d=ensureCGearButtons(p).document;d.buttons.push(newButton(d,"pokeradar"));
    await installCGearQuickActions(p);
    expect(getCGearQuickActionsStatus(p)).toMatchObject({ installed:true,compatible:true,updateAvailable:false });
    const reopened=makeProject(v,await exportModifiedRom(p));
    expect(reopened.cgearButtons).toBeUndefined(); // Recovery is lazy for this small fixture loader.
    expect(getCGearQuickActionsStatus(reopened)).toMatchObject({ installed:true,compatible:true,updateAvailable:false });
    expect(reopened.cgearButtons!.document).toEqual(d);
  });

  it('rejects incompatible native phenomenon code and overlapping hooks atomically',async()=>{
    const p=makeProject(v);assets();await installCGearQuickActions(p);
    const signature=manifest.games[v].signatures.find(s=>s.label==='QaPhenomenonInterval')!;
    const rom=new NintendoDSRom(p.originalRomBytes!),overlay=rom.loadArm9Overlays([36]).get(36)!;
    p.overlays[36]=overlay.data.slice();p.overlays[36]![signature.address-overlay.ramAddress]^=1;
    const before=structuredClone(p.fileSystem);
    expect(getCGearQuickActionsStatus(p).compatible).toBe(false);
    await expect(installCGearQuickActions(p)).rejects.toThrow();deepStrictEqual(p.fileSystem, before);
    delete p.overlays[36];
    const own=p.fileSystem!.additions![`patches/CGearQuickActions${v}.dll`],other=parseRpm(own,{allowedMagics:['DLXF']});
    other.relocations=other.relocations.filter(r=>r.target.module==='36'&&r.target.address===signature.address);
    stageCodeInjectionDll(p,'OtherPhenomenon.dll',writeRpm(other,{ident:'DLXF'}));
    expect(getCGearQuickActionsStatus(p)).toMatchObject({compatible:false,message:expect.stringContaining('Conflicting')});
  });
  it('updates the 0.5.3 runtime to HM02 Fly and retains its design through export',async()=>{
    const p=makeProject(v);assets();await installCGearQuickActions(p);
    const path=`patches/CGearQuickActions${v}.dll`;
    p.fileSystem!.additions![path]=new Uint8Array(readFileSync(new URL(`./fixtures/cgear-quick-actions-v0.5.3/CGearQuickActions${v}.dll`,import.meta.url)));
    expect(getCGearQuickActionsStatus(p)).toMatchObject({installed:true,compatible:true,updateAvailable:true});
    const button=ensureCGearButtons(p).document.buttons[3];button.action="mapFlyHm";button.flag={id:200,when:"clear"};
    await installCGearQuickActions(p);
    const reopened=makeProject(v,await exportModifiedRom(p));
    expect(getCGearQuickActionsStatus(reopened)).toMatchObject({installed:true,compatible:true,enabled:true,updateAvailable:false});
    expect(reopened.cgearButtons!.applied!.buttons[3]).toMatchObject({id:4,action:"mapFlyHm",flag:{id:200,when:"clear"}});
    const rom=new NintendoDSRom(reopened.originalRomBytes!),arc=new NARC(rom.files[rom.fileId(manifest.archivePath)]);
    expect(arc.files[0][32+3*16+2]).toBe(19);expect(arc.files[0][32+3*16+4]).toBe(421&255);
  });
  it.each([1,2,3,4,5] as const)('updates graphics version %s and restores native graphics on disable',async version=>{
    const p=makeProject(v);assets();await installCGearQuickActions(p);
    const arc=new NARC(p.fileSystem!.additions![manifest.archivePath]);legacyControls(arc);const backup=new NARC(arc.files[14]);
    const old=buttonGraphics(backup,undefined,true,true,version),metadata=JSON.parse(new TextDecoder().decode(arc.files[13]));
    if(version<4){delete metadata.nativeGraphics.muteControl;arc.files[0][46]=0;}const h=arc.files[0];writeU32(h,28,fingerprint(new Uint8Array([...h.subarray(0,28),...h.subarray(32)])));if(version===1)delete metadata.nativeGraphics.version;else metadata.nativeGraphics.version=version;
    metadata.nativeGraphics.packedFingerprint=fingerprint(old.save());
    arc.files[13]=new TextEncoder().encode(JSON.stringify(metadata));p.fileSystem!.additions![manifest.archivePath]=arc.save();
    const rom=new NintendoDSRom(p.originalRomBytes!),id=rom.fileId('a/2/8/7'),native=new NARC(p.fileSystem!.replacements[id]);
    native.files[16]=old.files[0];native.files[17]=old.files[1];p.fileSystem!.replacements[id]=native.save();
    expect(getCGearQuickActionsStatus(p).compatible).toBe(true);const doc=structuredClone(p.cgearButtons!.document);
    await installCGearQuickActions(p);expect(p.cgearButtons!.document).toEqual(doc);
    const updated=new NARC(p.fileSystem!.replacements[id]);expect(updated.files[16]).not.toEqual(old.files[0]);
    disableCGearQuickActions(p);const restored=new NARC(p.fileSystem!.replacements[id]);
    deepStrictEqual(restored.files[16], backup.files[0]);deepStrictEqual(restored.files[17], backup.files[1]);
  });
  it('rejects an unknown PC script atomically and allows a design without PC',async()=>{
    const p=makeProject(v);assets();await installCGearQuickActions(p);
    const rom=new NintendoDSRom(p.originalRomBytes!),id=rom.fileId(manifest.pcScript.archive),arc=new NARC(rom.files[id]);
    arc.files[manifest.pcScript.member][30]^=1;p.fileSystem!.replacements[id]=arc.save();
    const before=structuredClone(p.fileSystem),applied=structuredClone(p.cgearButtons!.applied);
    await expect(installCGearQuickActions(p)).rejects.toThrow(/PC storage script.*unrecognized/);
    deepStrictEqual(p.fileSystem, before);expect(p.cgearButtons!.applied).toEqual(applied);
    p.cgearButtons!.document.buttons=p.cgearButtons!.document.buttons.filter(b=>b.action!=="pc");
    await installCGearQuickActions(p);expect(getCGearQuickActionsStatus(p).enabled).toBe(true);
  });
  it('persists the PC hide flag through updates, disabling, and ROM reopening',async()=>{
    const p=makeProject(v);assets();await installCGearQuickActions(p,{pcHideFlag:1509});
    expect(getCGearQuickActionsStatus(p).pcHideFlag).toBe(1509);
    await installCGearQuickActions(p);disableCGearQuickActions(p);
    const reopened=makeProject(v,await exportModifiedRom(p));
    expect(getCGearQuickActionsStatus(reopened)).toMatchObject({pcHideFlag:1509,enabled:false});
    await installCGearQuickActions(reopened);expect(getCGearQuickActionsStatus(reopened).pcHideFlag).toBe(1509);
    const before=structuredClone(reopened.fileSystem);
    for(const flag of [0,3060,0x4000,1.5,NaN]) {
      await expect(installCGearQuickActions(reopened,{pcHideFlag:flag})).rejects.toThrow(/saved flag/u);
      deepStrictEqual(reopened.fileSystem, before);
    }
  });
  it("recovers eight buttons and separates unapplied drafts from working ROM data",async()=>{
    const p=makeProject(v);assets();const state=ensureCGearButtons(p);
    while(state.document.buttons.length<8)state.document.buttons.push(newButton(state.document));
    await installCGearQuickActions(p);p.cgearButtons!.document.buttons[0].label="TOOLONGTOWORK";
    const applied=structuredClone(p.cgearButtons!.applied),before=structuredClone(p.fileSystem);
    await expect(installCGearQuickActions(p)).rejects.toThrow(/28 foreground/);
    deepStrictEqual(p.fileSystem, before);expect(p.cgearButtons!.applied).toEqual(applied);
    const reopened=makeProject(v,await exportModifiedRom(p));expect(getCGearQuickActionsStatus(reopened).compatible).toBe(true);
    expect(reopened.cgearButtons!.document.buttons[0].label).toBe("TOOLONGTOWORK");expect(reopened.cgearButtons!.applied).toEqual(applied);
    expect(hasUnappliedButtons(reopened)).toBe(true);
  });
  it("exports an uninstalled draft without installing a native runtime",async()=>{
    const p=makeProject(v);ensureCGearButtons(p).document.buttons[0].label="DRAFT";
    const reopened=makeProject(v,await exportModifiedRom(p));
    expect(getCGearQuickActionsStatus(reopened)).toMatchObject({installed:false,enabled:false,compatible:true});
    expect(reopened.cgearButtons!.document.buttons[0].label).toBe("DRAFT");expect(reopened.cgearButtons!.applied).toBeUndefined();
  });
  it("installs atomically, preserves native overlays, disables, and restores after export", async () => {
    const p = makeProject(v);assets();const original = new NintendoDSRom(p.originalRomBytes!);
    expect(getCGearQuickActionsStatus(p)).toMatchObject({compatible:true,installed:false});
    const result = await installCGearQuickActions(p);
    expect(getCGearQuickActionsStatus(p)).toMatchObject({compatible:true,installed:true,enabled:true,canRemove:true});
    await installCGearQuickActions(p);expect(listCodeInjectionDlls(p).filter(e=>e.fileName===result.fileName)).toHaveLength(1);
    disableCGearQuickActions(p);expect(getCGearQuickActionsStatus(p).enabled).toBe(false);
    const exported = new NintendoDSRom(await exportModifiedRom(p));
    for(const id of [12,36,79]) expect(exported.loadArm9Overlays([id]).get(id)!.data).toEqual(original.loadArm9Overlays([id]).get(id)!.data);
    const reopened = makeProject(v,exported.data);
    expect(getCGearQuickActionsStatus(reopened)).toMatchObject({installed:true,enabled:false,compatible:true,canRemove:true});
    await installCGearQuickActions(reopened);expect(getCGearQuickActionsStatus(reopened).enabled).toBe(true);
    expect(reopened.fileSystem!.replacements[exported.fileId(result.path)]).toBeDefined();
    expect(reopened.fileSystem!.replacements[exported.fileId(manifest.archivePath)]).toBeDefined();
    expect(Object.keys(reopened.fileSystem!.additions ?? {})).toHaveLength(0);
    removeCGearQuickActions(reopened);
    const stripped = new NintendoDSRom(await exportModifiedRom(reopened));
    expect(stripped.filenames.idOf(result.path)).toBeUndefined();
    expect(new NARC(stripped.getFileByName("a/2/8/7")).files).toEqual(new NARC(original.getFileByName("a/2/8/7")).files);
    const strippedStatus = getCGearQuickActionsStatus(makeProject(v, stripped.data));
    expect(strippedStatus.compatible, strippedStatus.message).toBe(true);
    expect(strippedStatus).toMatchObject({ installed: false, enabled: false });
  });
  it("removes a staged installation and rejects conflicting hooks", async () => {
    const p = makeProject(v);assets();await installCGearQuickActions(p);removeCGearQuickActions(p);
    expect(getCGearQuickActionsStatus(p)).toMatchObject({compatible:true,installed:false});
    expect(p.fileSystem!.additions![manifest.archivePath]).toBeUndefined();
    const rpm = parseRpm(new Uint8Array(readFileSync(new URL(`../assets/codeinjection/CGearQuickActions${v}.dll`,import.meta.url))),{allowedMagics:["DLXF"]});
    rpm.code[0]^=1;stageCodeInjectionDll(p,"OtherCgear.dll",writeRpm(rpm,{ident:"DLXF"}));
    expect(getCGearQuickActionsStatus(p)).toMatchObject({compatible:false});
    await expect(installCGearQuickActions(p)).rejects.toThrow(/OtherCgear/u);
  });
  it("failed bundle retrieval leaves previous installation unchanged", async () => {
    const p = makeProject(v);assets();await installCGearQuickActions(p);disableCGearQuickActions(p);
    const before = structuredClone({arm:p.arm9,files:p.fileSystem,modules:p.codeInjection,changes:p.actionChangelog});
    vi.stubGlobal("fetch",vi.fn(async()=>new Response(new Uint8Array([1,2]))));
    await expect(installCGearQuickActions(p)).rejects.toThrow(`${manifest.games[v].fileName} does not match version ${manifest.version}`);
    deepStrictEqual({arm:p.arm9,files:p.fileSystem,modules:p.codeInjection,changes:p.actionChangelog}, before);
  });
  it("rejects modified native code with its exact location", async () => {
    const p = makeProject(v), s=manifest.games[v].signatures.find(s=>s.module==="ARM9")!;
    p.arm9[s.address-0x02004000]^=1;
    expect(getCGearQuickActionsStatus(p).message).toContain(`0x${s.address.toString(16)}`);
    await expect(installCGearQuickActions(p)).rejects.toThrow(/Unrecognized/u);
  });
  it("rejects palette conflicts before staging any files",async()=>{
    const p=makeProject(v),r=new NintendoDSRom(p.originalRomBytes!),id=r.fileId("a/2/8/7"),arc=new NARC(r.files[id]);
    arc.files[14][40+7*32]=1;p.fileSystem={replacements:{[id]:arc.save()}};
    expect(getCGearQuickActionsStatus(p).message).toMatch(/palette banks 7/u);
    await expect(installCGearQuickActions(p)).rejects.toThrow(/palette banks/u);
    expect(listCodeInjectionDlls(p)).toHaveLength(0);
  });
  it('uses the loaded ROM patterns and detects corrupted private pattern data',async()=>{
    const p=makeProject(v),r=new NintendoDSRom(p.originalRomBytes!),id=r.fileId('a/2/8/7'),native=new NARC(r.files[id]);
    native.files[20][176]=0xd9;p.fileSystem={replacements:{[id]:native.save()}};assets();await installCGearQuickActions(p);
    const archive=new NARC(p.fileSystem!.additions![manifest.archivePath]);expect(archive.files[12][512]).toBe(0xd9);
    expect(getCGearQuickActionsStatus(p).compatible).toBe(true);
    archive.files[12][512]^=1;p.fileSystem!.additions![manifest.archivePath]=archive.save();
    expect(getCGearQuickActionsStatus(p).message).toMatch(/integrity check/u);
  });
  it("preserves skin edits while packing and restoring only the owned sprite members",async()=>{
    const p=makeProject(v),r=new NintendoDSRom(p.originalRomBytes!),id=r.fileId("a/2/8/7"),native=new NARC(r.files[id]);
    const original=native.files.map(b=>b.slice());
    native.files[4][41]^=3;native.files[10][0]^=1;
    p.fileSystem={replacements:{[id]:native.save()}};assets();await installCGearQuickActions(p);
    // A skin change made after installation must also survive subsequent updates.
    const installed=new NARC(p.fileSystem.replacements[id]);installed.files[4][42]^=7;
    p.fileSystem.replacements[id]=installed.save();await installCGearQuickActions(p);
    disableCGearQuickActions(p);
    const restored=new NARC(p.fileSystem.replacements[id]);
    deepStrictEqual(restored.files[16], original[16]);deepStrictEqual(restored.files[17], original[17]);
    for(let i=0;i<native.files.length;i++)if(i!==16&&i!==17)deepStrictEqual(restored.files[i], installed.files[i]);
    await installCGearQuickActions(p);removeCGearQuickActions(p);
    const removed=new NARC(p.fileSystem.replacements[id]);
    deepStrictEqual(removed.files[16], original[16]);deepStrictEqual(removed.files[17], original[17]);
    deepStrictEqual(removed.files[4], installed.files[4]);
  });
  it("rejects an unknown edit to owned sprite data without replacing it",async()=>{
    const p=makeProject(v),r=new NintendoDSRom(p.originalRomBytes!),id=r.fileId("a/2/8/7");assets();await installCGearQuickActions(p);
    const native=new NARC(p.fileSystem!.replacements[id]);native.files[16][12]^=1;
    p.fileSystem!.replacements[id]=native.save();const before=structuredClone(p.fileSystem);
    await expect(installCGearQuickActions(p)).rejects.toThrow(/graphics changed after installation/u);
    deepStrictEqual(p.fileSystem, before);
  });
});

async function outdatedPatchProject() {
  const project = makeProject("B2");
  assets();
  await installCGearQuickActions(project);
  disableCGearQuickActions(project);
  const bundle = new Uint8Array(readFileSync(new URL("../assets/codeinjection/PMC_B2.rpm", import.meta.url)));
  installPmcBytes(project, expandBundledPmcWorkHeap(bundle, 5), project.originalRomBytes!);
  const legacy = new Uint8Array(readFileSync(new URL("./fixtures/cgear-quick-actions-v0.5.7/CGearQuickActionsB2.dll", import.meta.url)));
  stageCodeInjectionDll(project, "CGearQuickActionsB2.dll", legacy);
  return project;
}

describe("Code Injection updates", () => {
  it("updates installed patches in order and preserves disabled C-Gear and its unsaved designs", async () => {
    const project = await outdatedPatchProject();
    const document = project.cgearButtons!.document;
    document.buttons.push(newButton(document, "systemShop"));
    const draft = structuredClone(document);
    const plan = getCodeInjectionUpdates(project);
    expect(plan.map(({ id, blocker }) => [id, blocker])).toEqual([["pmc", undefined], ["cgear", undefined]]);
    const progress = vi.fn();
    await expect(applyCodeInjectionUpdates(project, ["pmc", "cgear"], progress)).resolves.toBe(2);
    expect(progress.mock.calls).toEqual([[0, 2, "PMC"], [1, 2, "C-Gear Quick Actions"]]);
    expect(project.codeInjection?.pmc?.workHeapKiB).toBe(6);
    expect(getCGearQuickActionsStatus(project)).toMatchObject({ enabled: false, updateAvailable: false });
    expect(project.cgearButtons!.document).toEqual(draft);
    expect(project.cgearButtons!.applied?.buttons).not.toContainEqual(draft.buttons.at(-1));
    expect(getCodeInjectionUpdates(project)).toEqual([]);
  });

  it("updates just the selected C-Gear patch while PMC also has an update", async () => {
    const project = await outdatedPatchProject();
    const plan = selectCodeInjectionUpdates(getCodeInjectionUpdates(project), "cgear");
    expect(plan.map(row => row.id)).toEqual(["cgear"]);
    await expect(applyCodeInjectionUpdates(project, ["cgear"], vi.fn(), "cgear")).resolves.toBe(1);
    expect(getCGearQuickActionsStatus(project)).toMatchObject({ updateAvailable: false, enabled: false });
    expect(project.codeInjection?.pmc?.workHeapKiB).toBe(5);
    expect(getCodeInjectionUpdates(project).map(row => row.id)).toEqual(["pmc"]);
  });

  it("includes C-Gear and Item Expansion when the PMC update requires the smaller Battle Bag", async () => {
    assets();
    const base = makeProject("B2");
    const rom = new NintendoDSRom(base.originalRomBytes!);
    const pockets = new NARC();
    pockets.files = [new Uint8Array(639)];
    const project = makeProject("B2", rom.save({ addedFiles: [{ path: "a/2/2/8", bytes: pockets.save() }] }));
    await installCGearQuickActions(project);
    await installCodeInjectionPatch(project, stageItemExpansion);
    project.codeInjection!.itemExpansion!.version = 1;
    const legacy = new Uint8Array(readFileSync(new URL("./fixtures/cgear-quick-actions-v0.5.7/CGearQuickActionsB2.dll", import.meta.url)));
    stageCodeInjectionDll(project, "CGearQuickActionsB2.dll", legacy);
    expect(getItemExpansionStatus(project)).toMatchObject({ compatible: false, updateAvailable: true });
    const stockId = rom.fileId(manifest.shopInventory.archive);
    const stock = new NARC(rom.files[stockId]);
    stock.files[0] = new Uint8Array([0, 0, 255, 255]);
    project.fileSystem!.replacements[stockId] = stock.save();
    project.codeInjection!.pmc!.workHeapKiB = 5;
    expect(getCodeInjectionUpdates(project).map(({ id, blocker }) => [id, blocker])).toEqual([
      ["pmc", expect.stringContaining("Requires the Item Expansion update")],
      ["cgear", expect.stringContaining("Mart stock 0 contains an invalid item")],
      ["item-expansion", expect.stringContaining("Update C-Gear Quick Actions")],
    ]);
    stock.files[0] = new Uint8Array([0, 0, 17, 0]);
    project.fileSystem!.replacements[stockId] = stock.save();
    const plan = getCodeInjectionUpdates(project);
    expect(plan.map(({ id, blocker }) => [id, blocker]))
      .toEqual([["pmc", undefined], ["cgear", undefined], ["item-expansion", undefined]]);
    expect(plan[1].detail).toContain("Packs stocked items in 1 Pokémart inventory");
    expect(selectCodeInjectionUpdates(plan, "item-expansion").map(row => row.id)).toEqual(["cgear", "item-expansion"]);
    expect(selectCodeInjectionUpdates(plan, "pmc").map(row => row.id)).toEqual(["pmc", "cgear", "item-expansion"]);
    const before = structuredClone(project);
    await expect(applyCodeInjectionUpdates(project, ["pmc"], vi.fn(), "pmc")).rejects.toThrow("available updates changed");
    deepStrictEqual(structuredClone(project), before);
    const progress = vi.fn();
    await expect(applyCodeInjectionUpdates(project, ["pmc", "cgear", "item-expansion"], progress, "pmc")).resolves.toBe(3);
    expect(progress.mock.calls).toEqual([[0, 3, "PMC"], [1, 3, "C-Gear Quick Actions"], [2, 3, "Item Expansion"]]);
    expect(new NARC(getRomFileBytes(project, rom, stockId)).files[0]).toEqual(new Uint8Array([17, 0, 0, 0]));
    expect(getCodeInjectionUpdates(project)).toEqual([]);
  });

  it("keeps the project intact when the confirmation is stale or a later update fails", async () => {
    const project = await outdatedPatchProject();
    const before = structuredClone(project);
    await expect(applyCodeInjectionUpdates(project, ["cgear", "pmc"], vi.fn())).rejects.toThrow("available updates changed");
    deepStrictEqual(project, before);
    const fetchAsset = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: URL) => input.pathname.endsWith("CGearQuickActionsB2.dll")
      ? new Response(null, { status: 404 }) : fetchAsset(input)));
    const progress = vi.fn();
    await expect(applyCodeInjectionUpdates(project, ["pmc", "cgear"], progress)).rejects.toThrow(/C-Gear Quick Actions.*Could not load/u);
    expect(progress).toHaveBeenCalledTimes(2);
    deepStrictEqual(project, before);
  });
});
